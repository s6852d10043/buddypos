-- 20261207_group3_strict_rls_and_table_lock.sql
-- 1. Strict RLS: Remove wide-open public write policies on orders, order_items, tables, customers
-- 2. Hide sensitive restaurant columns (staff_token, owner PII) from anon role
-- 3. Server-validated Staff Session & Operational RPCs
-- 4. Enforce Table-Open Lock in submit_table_order (customers can only order when table.status = 'occupied')

-- =========================================================
-- A. Update submit_table_order: Enforce Table-Open Lock
--    - Customers (p_staff_token IS NULL) can ONLY order if table.status = 'occupied'
--    - Staff (valid p_staff_token) can auto-open the table when taking an order
-- =========================================================
DROP FUNCTION IF EXISTS public.submit_table_order(uuid, uuid, jsonb, text);

CREATE OR REPLACE FUNCTION public.submit_table_order(
  p_restaurant_id uuid,
  p_table_uuid uuid,
  p_items jsonb,
  p_notes text DEFAULT NULL,
  p_staff_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_table record;
  v_is_staff boolean := false;
  v_parsed_table_id bigint;
  v_open_count integer;
  v_round_note text;
  v_order_id bigint;
  v_subtotal numeric := 0;
  v_item jsonb;
  v_menu record;
  v_qty integer;
  v_extra numeric;
  v_unit_price numeric;
  v_opt jsonb;
  v_grp jsonb;
  v_choice jsonb;
  v_opt_names text[];
  v_display_name text;
  v_inserted_count integer := 0;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'กรุณาเลือกรายการอาหารอย่างน้อย 1 รายการ');
  END IF;

  SELECT id, status, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบข้อมูลร้านค้า');
  END IF;

  IF v_rest.status IN ('pending', 'suspended') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ร้านค้ายังไม่เปิดรับออเดอร์ในขณะนี้');
  END IF;

  IF p_staff_token IS NOT NULL AND p_staff_token <> '' AND v_rest.staff_token = p_staff_token THEN
    v_is_staff := true;
  END IF;

  SELECT id, restaurant_id, table_number, status INTO v_table
  FROM public.tables
  WHERE id = p_table_uuid AND restaurant_id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบข้อมูลโต๊ะอาหาร');
  END IF;

  -- ล็อก QR โต๊ะ: ลูกค้าทั่วไปไม่สามารถสั่งอาหารได้จนกว่าพนักงานจะกด "เปิดโต๊ะ" (status = 'occupied')
  IF NOT v_is_staff AND COALESCE(v_table.status, 'available') <> 'occupied' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'โต๊ะนี้ยังไม่ได้เปิดให้บริการ กรุณาแจ้งพนักงานเพื่อเปิดโต๊ะก่อนสั่งอาหารครับ'
    );
  END IF;

  v_parsed_table_id := COALESCE(
    NULLIF(regexp_replace(COALESCE(v_table.table_number, ''), '[^0-9]', '', 'g'), '')::bigint,
    1
  );

  SELECT COUNT(*) INTO v_open_count
  FROM public.orders
  WHERE restaurant_id = p_restaurant_id
    AND status NOT IN ('paid', 'cancelled')
    AND (table_uuid = p_table_uuid OR (table_uuid IS NULL AND table_id = v_parsed_table_id));

  v_round_note := COALESCE(
    NULLIF(TRIM(COALESCE(p_notes, '')), ''),
    CASE WHEN v_open_count > 0 THEN 'สั่งเพิ่ม #' || (v_open_count + 1) ELSE NULL END
  );

  INSERT INTO public.orders (
    restaurant_id,
    table_id,
    table_uuid,
    subtotal,
    total_amount,
    status,
    payment_method,
    notes
  )
  VALUES (
    p_restaurant_id,
    v_parsed_table_id,
    p_table_uuid,
    0,
    0,
    'pending',
    'cash',
    v_round_note
  )
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := GREATEST(1, COALESCE((v_item->>'quantity')::integer, 1));

    SELECT id, name, price, category, is_available, option_groups
    INTO v_menu
    FROM public.menu_items
    WHERE id = (v_item->>'menu_item_id')::uuid
      AND restaurant_id = p_restaurant_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ไม่พบเมนูอาหารบางรายการในร้านนี้';
    END IF;

    IF COALESCE(v_menu.is_available, true) = false THEN
      RAISE EXCEPTION 'เมนู "%" หมดชั่วคราว กรุณานำออกจากตะกร้าแล้วลองใหม่', v_menu.name;
    END IF;

    v_extra := 0;
    v_opt_names := ARRAY[]::text[];

    IF v_item ? 'selected_options' AND jsonb_typeof(v_item->'selected_options') = 'array' THEN
      FOR v_opt IN SELECT * FROM jsonb_array_elements(v_item->'selected_options')
      LOOP
        IF COALESCE(v_opt->>'name', v_opt->>'label', '') <> '' THEN
          v_opt_names := array_append(v_opt_names, COALESCE(v_opt->>'name', v_opt->>'label'));
        END IF;

        IF v_menu.option_groups IS NOT NULL AND jsonb_typeof(v_menu.option_groups) = 'array' THEN
          FOR v_grp IN SELECT * FROM jsonb_array_elements(v_menu.option_groups)
          LOOP
            IF v_grp ? 'choices' AND jsonb_typeof(v_grp->'choices') = 'array' THEN
              FOR v_choice IN SELECT * FROM jsonb_array_elements(v_grp->'choices')
              LOOP
                IF (
                  (v_opt->>'id' IS NOT NULL AND v_choice->>'id' = v_opt->>'id')
                  OR (
                    COALESCE(v_opt->>'name', v_opt->>'label', '') <> ''
                    AND COALESCE(v_choice->>'name', v_choice->>'label', '') = COALESCE(v_opt->>'name', v_opt->>'label', '')
                  )
                ) THEN
                  v_extra := v_extra + GREATEST(0, COALESCE((v_choice->>'price')::numeric, (v_choice->>'extra_price')::numeric, 0));
                  EXIT;
                END IF;
              END LOOP;
            END IF;
          END LOOP;
        END IF;
      END LOOP;
    END IF;

    v_unit_price := GREATEST(0, COALESCE(v_menu.price, 0) + v_extra);
    v_display_name := CASE
      WHEN array_length(v_opt_names, 1) > 0
      THEN v_menu.name || ' (' || array_to_string(v_opt_names, ', ') || ')'
      ELSE v_menu.name
    END;

    INSERT INTO public.order_items (
      order_id,
      menu_item_id,
      item_name,
      category,
      quantity,
      price_per_item,
      selected_options,
      notes,
      status
    )
    VALUES (
      v_order_id,
      v_menu.id,
      v_display_name,
      COALESCE(v_menu.category, 'ทั่วไป'),
      v_qty,
      v_unit_price,
      COALESCE(v_item->'selected_options', '[]'::jsonb),
      NULLIF(TRIM(COALESCE(v_item->>'notes', '')), ''),
      'pending'
    );

    v_subtotal := v_subtotal + (v_unit_price * v_qty);
    v_inserted_count := v_inserted_count + 1;
  END LOOP;

  UPDATE public.orders
  SET subtotal = v_subtotal,
      total_amount = v_subtotal
  WHERE id = v_order_id;

  IF v_is_staff THEN
    UPDATE public.tables
    SET status = 'occupied',
        occupied_at = COALESCE(occupied_at, now())
    WHERE id = p_table_uuid;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'item_count', v_inserted_count,
    'subtotal', v_subtotal,
    'total_amount', v_subtotal
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- =========================================================
-- B. Staff Session & Operations RPCs (Server-Validated)
-- =========================================================

-- 1. Verify staff session without exposing staff_token via anon SELECT
CREATE OR REPLACE FUNCTION public.staff_verify_session(
  p_restaurant_id uuid,
  p_staff_token text,
  p_staff_account_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_staff record;
BEGIN
  SELECT
    id, name, image_url, status, staff_token,
    promptpay_id, promptpay_type, promptpay_name,
    bank_name, bank_account_no, bank_account_name,
    COALESCE(vat_rate, 0) AS vat_rate,
    COALESCE(service_charge_rate, 0) AS service_charge_rate
  INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'store_not_found');
  END IF;

  IF v_rest.status IN ('pending', 'suspended') THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_rest.status);
  END IF;

  IF COALESCE(v_rest.staff_token, '') = '' OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_token');
  END IF;

  IF p_staff_account_id IS NOT NULL THEN
    SELECT id, display_name, role, is_active
    INTO v_staff
    FROM public.staff_accounts
    WHERE id = p_staff_account_id
      AND restaurant_id = p_restaurant_id;

    IF NOT FOUND OR NOT COALESCE(v_staff.is_active, false) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'staff_disabled');
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'restaurant', jsonb_build_object(
      'id', v_rest.id,
      'name', v_rest.name,
      'image_url', v_rest.image_url,
      'status', v_rest.status,
      'promptpay_id', v_rest.promptpay_id,
      'promptpay_type', COALESCE(v_rest.promptpay_type, 'phone'),
      'promptpay_name', v_rest.promptpay_name,
      'bank_name', v_rest.bank_name,
      'bank_account_no', v_rest.bank_account_no,
      'bank_account_name', v_rest.bank_account_name,
      'vat_rate', v_rest.vat_rate,
      'service_charge_rate', v_rest.service_charge_rate
    ),
    'staff_name', v_staff.display_name,
    'staff_role', v_staff.role
  );
END;
$$;

-- 2. Staff Open Table (Unlocks the table's existing QR for customers to order)
CREATE OR REPLACE FUNCTION public.staff_open_table(
  p_restaurant_id uuid,
  p_staff_token text,
  p_table_uuid uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
BEGIN
  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  UPDATE public.tables
  SET status = 'occupied',
      occupied_at = now()
  WHERE id = p_table_uuid
    AND restaurant_id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบข้อมูลโต๊ะนี้ในร้าน');
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 3. Staff Clear Table (Cancels open orders for this table & locks QR back to 'available')
CREATE OR REPLACE FUNCTION public.staff_clear_table(
  p_restaurant_id uuid,
  p_staff_token text,
  p_table_uuid uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_table record;
  v_parsed_num bigint;
BEGIN
  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  SELECT id, table_number INTO v_table
  FROM public.tables
  WHERE id = p_table_uuid AND restaurant_id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบข้อมูลโต๊ะนี้');
  END IF;

  v_parsed_num := COALESCE(
    NULLIF(regexp_replace(COALESCE(v_table.table_number, ''), '[^0-9]', '', 'g'), '')::bigint,
    -1
  );

  UPDATE public.orders
  SET status = 'cancelled'
  WHERE restaurant_id = p_restaurant_id
    AND status IN ('pending', 'cooking', 'ready', 'served')
    AND (table_uuid = p_table_uuid OR (table_uuid IS NULL AND table_id = v_parsed_num));

  UPDATE public.tables
  SET status = 'available',
      occupied_at = NULL
  WHERE id = p_table_uuid
    AND restaurant_id = p_restaurant_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 4. Staff Update Order Status (pending -> cooking -> ready -> served)
CREATE OR REPLACE FUNCTION public.staff_update_order_status(
  p_restaurant_id uuid,
  p_staff_token text,
  p_order_id bigint,
  p_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
BEGIN
  IF p_status NOT IN ('pending', 'cooking', 'ready', 'served', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สถานะออเดอร์ไม่ถูกต้อง');
  END IF;

  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  UPDATE public.orders
  SET status = p_status
  WHERE id = p_order_id
    AND restaurant_id = p_restaurant_id
    AND status <> 'paid';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบออเดอร์หรือออเดอร์ถูกปิดบิลไปแล้ว');
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 5. Staff Move Table (Atomic move orders + swap table status)
CREATE OR REPLACE FUNCTION public.staff_move_table(
  p_restaurant_id uuid,
  p_staff_token text,
  p_source_table_uuid uuid,
  p_target_table_uuid uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_src record;
  v_tgt record;
  v_src_num bigint;
  v_tgt_num bigint;
BEGIN
  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  SELECT id, table_number INTO v_src FROM public.tables WHERE id = p_source_table_uuid AND restaurant_id = p_restaurant_id;
  SELECT id, table_number INTO v_tgt FROM public.tables WHERE id = p_target_table_uuid AND restaurant_id = p_restaurant_id;

  IF v_src.id IS NULL OR v_tgt.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบโต๊ะต้นทางหรือโต๊ะปลายทาง');
  END IF;

  v_src_num := COALESCE(NULLIF(regexp_replace(COALESCE(v_src.table_number, ''), '[^0-9]', '', 'g'), '')::bigint, -1);
  v_tgt_num := COALESCE(NULLIF(regexp_replace(COALESCE(v_tgt.table_number, ''), '[^0-9]', '', 'g'), '')::bigint, 1);

  UPDATE public.orders
  SET table_uuid = p_target_table_uuid,
      table_id = v_tgt_num
  WHERE restaurant_id = p_restaurant_id
    AND status IN ('pending', 'cooking', 'ready', 'served')
    AND (table_uuid = p_source_table_uuid OR (table_uuid IS NULL AND table_id = v_src_num));

  UPDATE public.tables SET status = 'available', occupied_at = NULL WHERE id = p_source_table_uuid;
  UPDATE public.tables SET status = 'occupied', occupied_at = now() WHERE id = p_target_table_uuid;

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 6. Staff Register Customer safely
CREATE OR REPLACE FUNCTION public.staff_register_customer(
  p_restaurant_id uuid,
  p_staff_token text,
  p_phone text,
  p_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_clean_phone text;
  v_existing record;
  v_inserted record;
BEGIN
  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  v_clean_phone := regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'เบอร์โทรศัพท์ไม่ถูกต้อง');
  END IF;

  SELECT * INTO v_existing FROM public.customers WHERE phone = v_clean_phone LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'customer', to_jsonb(v_existing), 'existed', true);
  END IF;

  INSERT INTO public.customers (phone, name)
  VALUES (v_clean_phone, COALESCE(NULLIF(TRIM(COALESCE(p_name, '')), ''), 'ลูกค้าสมาชิก'))
  RETURNING * INTO v_inserted;

  RETURN jsonb_build_object('ok', true, 'customer', to_jsonb(v_inserted), 'existed', false);
END;
$$;

-- =========================================================
-- C. STRICT RLS HARDENING (Drop wide-open public write policies)
-- =========================================================
DROP POLICY IF EXISTS "Public can insert orders" ON public.orders;
DROP POLICY IF EXISTS "Public can update orders" ON public.orders;
DROP POLICY IF EXISTS "Public can insert order items" ON public.order_items;
DROP POLICY IF EXISTS "Public can update order items" ON public.order_items;
DROP POLICY IF EXISTS "tables_update_public" ON public.tables;
DROP POLICY IF EXISTS "customers_update_public" ON public.customers;

-- Replace with Owner / SuperAdmin authenticated write policies
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'orders' AND policyname = 'orders_write_owner') THEN
    CREATE POLICY orders_write_owner ON public.orders
      FOR ALL TO authenticated
      USING (is_super_admin() OR EXISTS (SELECT 1 FROM public.restaurants r WHERE r.id = orders.restaurant_id AND r.owner_id = auth.uid()))
      WITH CHECK (is_super_admin() OR EXISTS (SELECT 1 FROM public.restaurants r WHERE r.id = orders.restaurant_id AND r.owner_id = auth.uid()));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'order_items' AND policyname = 'order_items_write_owner') THEN
    CREATE POLICY order_items_write_owner ON public.order_items
      FOR ALL TO authenticated
      USING (is_super_admin() OR EXISTS (SELECT 1 FROM public.orders o JOIN public.restaurants r ON r.id = o.restaurant_id WHERE o.id = order_items.order_id AND r.owner_id = auth.uid()))
      WITH CHECK (is_super_admin() OR EXISTS (SELECT 1 FROM public.orders o JOIN public.restaurants r ON r.id = o.restaurant_id WHERE o.id = order_items.order_id AND r.owner_id = auth.uid()));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'tables' AND policyname = 'tables_update_owner') THEN
    CREATE POLICY tables_update_owner ON public.tables
      FOR UPDATE TO authenticated
      USING (is_super_admin() OR EXISTS (SELECT 1 FROM public.restaurants r WHERE r.id = tables.restaurant_id AND r.owner_id = auth.uid()))
      WITH CHECK (is_super_admin() OR EXISTS (SELECT 1 FROM public.restaurants r WHERE r.id = tables.restaurant_id AND r.owner_id = auth.uid()));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'customers' AND policyname = 'customers_update_admin') THEN
    CREATE POLICY customers_update_admin ON public.customers
      FOR UPDATE TO authenticated
      USING (is_super_admin())
      WITH CHECK (is_super_admin());
  END IF;
END $$;

-- Hide sensitive columns (staff_token, owner_email, owner_full_name, owner_phone) from anon
REVOKE SELECT ON public.restaurants FROM anon;
GRANT SELECT (
  id, name, owner_id, created_at, image_url,
  promptpay_id, promptpay_type, promptpay_name,
  bank_name, bank_account_no, bank_account_name,
  vat_rate, service_charge_rate, status,
  store_address, gallery_urls, store_code,
  store_ingredients, store_option_groups
) ON public.restaurants TO anon;

-- Grant execute on all new RPCs
GRANT EXECUTE ON FUNCTION public.submit_table_order(uuid, uuid, jsonb, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_verify_session(uuid, text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_open_table(uuid, text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_clear_table(uuid, text, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_update_order_status(uuid, text, bigint, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_move_table(uuid, text, uuid, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_register_customer(uuid, text, text, text) TO anon, authenticated;
