-- 20261207_group4_final_hardening_and_pos_essentials.sql
-- 1. Strict SELECT RLS on customers (prevent anon PII scraping) + staff_lookup_customer RPC
-- 2. Refund audit columns on orders + staff_get_paid_bills & staff_refund_order RPCs
-- 3. Take-Away / Counter Order support (p_table_uuid = NULL, auto queue #Q01) in submit_table_order

-- =========================================================
-- A. Refund & Order Type columns on orders
-- =========================================================
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'dine_in',
  ADD COLUMN IF NOT EXISTS queue_label text,
  ADD COLUMN IF NOT EXISTS refund_reason text,
  ADD COLUMN IF NOT EXISTS refunded_by text,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz;

-- =========================================================
-- B. Strict SELECT RLS on customers (block public/anon scraping)
-- =========================================================
DROP POLICY IF EXISTS "customers_select_public" ON public.customers;
DROP POLICY IF EXISTS "customers_insert_public" ON public.customers;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'customers' AND policyname = 'customers_select_owner_or_admin') THEN
    CREATE POLICY customers_select_owner_or_admin ON public.customers
      FOR SELECT TO authenticated
      USING (
        is_super_admin()
        OR EXISTS (
          SELECT 1
          FROM public.orders o
          JOIN public.restaurants r ON r.id = o.restaurant_id
          WHERE o.customer_id = customers.id
            AND r.owner_id = auth.uid()
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'customers' AND policyname = 'customers_insert_authenticated') THEN
    CREATE POLICY customers_insert_authenticated ON public.customers
      FOR INSERT TO authenticated
      WITH CHECK (true);
  END IF;
END $$;

-- Staff single-phone lookup RPC (server-validated, returns only exact phone match)
CREATE OR REPLACE FUNCTION public.staff_lookup_customer(
  p_restaurant_id uuid,
  p_staff_token text,
  p_phone text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_clean_phone text;
  v_cust record;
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

  SELECT id, name, phone, total_spent, visit_count, last_visit_at
  INTO v_cust
  FROM public.customers
  WHERE phone = v_clean_phone
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'found', false, 'customer', NULL);
  END IF;

  RETURN jsonb_build_object('ok', true, 'found', true, 'customer', to_jsonb(v_cust));
END;
$$;

-- =========================================================
-- C. Update submit_table_order to support Take-Away (p_table_uuid IS NULL for Staff)
-- =========================================================
DROP FUNCTION IF EXISTS public.submit_table_order(uuid, uuid, jsonb, text, text);

CREATE OR REPLACE FUNCTION public.submit_table_order(
  p_restaurant_id uuid,
  p_table_uuid uuid,
  p_items jsonb,
  p_notes text DEFAULT NULL,
  p_staff_token text DEFAULT NULL,
  p_order_type text DEFAULT 'dine_in'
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
  v_is_takeaway boolean := false;
  v_parsed_table_id bigint := 0;
  v_open_count integer := 0;
  v_today_q_count integer := 0;
  v_queue_label text := NULL;
  v_round_note text := NULL;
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

  v_is_takeaway := (p_order_type = 'takeaway' OR p_table_uuid IS NULL);

  IF v_is_takeaway THEN
    IF NOT v_is_staff THEN
      RETURN jsonb_build_object('ok', false, 'error', 'โหมดสั่งกลับบ้านสำหรับพนักงานเท่านั้น');
    END IF;

    SELECT COUNT(*) INTO v_today_q_count
    FROM public.orders
    WHERE restaurant_id = p_restaurant_id
      AND order_type = 'takeaway'
      AND (created_at AT TIME ZONE 'Asia/Bangkok')::date = (now() AT TIME ZONE 'Asia/Bangkok')::date;

    v_queue_label := 'กลับบ้าน #Q' || lpad((v_today_q_count + 1)::text, 2, '0');
    v_parsed_table_id := 0;
    v_round_note := COALESCE(NULLIF(TRIM(COALESCE(p_notes, '')), ''), v_queue_label);
  ELSE
    SELECT id, restaurant_id, table_number, status INTO v_table
    FROM public.tables
    WHERE id = p_table_uuid AND restaurant_id = p_restaurant_id;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบข้อมูลโต๊ะอาหาร');
    END IF;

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
      AND status NOT IN ('paid', 'cancelled', 'refunded')
      AND (table_uuid = p_table_uuid OR (table_uuid IS NULL AND table_id = v_parsed_table_id));

    v_round_note := COALESCE(
      NULLIF(TRIM(COALESCE(p_notes, '')), ''),
      CASE WHEN v_open_count > 0 THEN 'สั่งเพิ่ม #' || (v_open_count + 1) ELSE NULL END
    );
  END IF;

  INSERT INTO public.orders (
    restaurant_id,
    table_id,
    table_uuid,
    order_type,
    queue_label,
    subtotal,
    total_amount,
    status,
    payment_method,
    notes
  )
  VALUES (
    p_restaurant_id,
    v_parsed_table_id,
    CASE WHEN v_is_takeaway THEN NULL ELSE p_table_uuid END,
    CASE WHEN v_is_takeaway THEN 'takeaway' ELSE 'dine_in' END,
    v_queue_label,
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

  IF NOT v_is_takeaway AND v_is_staff THEN
    UPDATE public.tables
    SET status = 'occupied',
        occupied_at = COALESCE(occupied_at, now())
    WHERE id = p_table_uuid;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'queue_label', v_queue_label,
    'item_count', v_inserted_count,
    'subtotal', v_subtotal,
    'total_amount', v_subtotal
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- =========================================================
-- D. Staff Bill History & Refund RPCs
-- =========================================================
CREATE OR REPLACE FUNCTION public.staff_get_paid_bills(
  p_restaurant_id uuid,
  p_staff_token text,
  p_limit integer DEFAULT 40
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_bills jsonb;
BEGIN
  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_bills
  FROM (
    SELECT
      o.id,
      o.table_id,
      o.table_uuid,
      o.order_type,
      o.queue_label,
      o.status,
      o.subtotal,
      o.service_charge_amount,
      o.vat_amount,
      o.total_amount,
      o.payment_method,
      o.payment_amount,
      o.change_amount,
      o.customer_name,
      o.customer_phone,
      o.notes,
      o.created_at,
      o.paid_at,
      o.refund_reason,
      o.refunded_by,
      o.refunded_at,
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', oi.id,
              'item_name', oi.item_name,
              'quantity', oi.quantity,
              'price_per_item', oi.price_per_item,
              'notes', oi.notes,
              'status', oi.status
            )
          )
          FROM public.order_items oi
          WHERE oi.order_id = o.id
            AND COALESCE(oi.status, '') <> 'cancelled'
        ),
        '[]'::jsonb
      ) AS order_items
    FROM public.orders o
    WHERE o.restaurant_id = p_restaurant_id
      AND o.status IN ('paid', 'refunded')
      AND COALESCE(o.total_amount, 0) > 0
    ORDER BY COALESCE(o.paid_at, o.created_at) DESC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 40), 100))
  ) t;

  RETURN jsonb_build_object('ok', true, 'bills', v_bills);
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_refund_order(
  p_restaurant_id uuid,
  p_staff_token text,
  p_order_id bigint,
  p_reason text DEFAULT NULL,
  p_staff_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_ord record;
BEGIN
  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  SELECT id, status, total_amount, customer_id
  INTO v_ord
  FROM public.orders
  WHERE id = p_order_id
    AND restaurant_id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบบิลที่ต้องการคืนเงิน');
  END IF;

  IF v_ord.status <> 'paid' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'บิลนี้ไม่ได้อยู่ในสถานะชำระเงินแล้ว');
  END IF;

  UPDATE public.orders
  SET status = 'refunded',
      refund_reason = COALESCE(NULLIF(TRIM(COALESCE(p_reason, '')), ''), 'คืนเงินให้ลูกค้า'),
      refunded_by = COALESCE(NULLIF(TRIM(COALESCE(p_staff_name, '')), ''), 'แคชเชียร์'),
      refunded_at = now()
  WHERE id = p_order_id;

  IF v_ord.customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET total_spent = GREATEST(0, COALESCE(total_spent, 0) - COALESCE(v_ord.total_amount, 0)),
        visit_count = GREATEST(0, COALESCE(visit_count, 0) - 1)
    WHERE id = v_ord.customer_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'order_id', p_order_id);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.staff_lookup_customer(uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_table_order(uuid, uuid, jsonb, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_get_paid_bills(uuid, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_refund_order(uuid, text, bigint, text, text) TO anon, authenticated;
