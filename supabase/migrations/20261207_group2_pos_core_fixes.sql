-- 20261207_group2_pos_core_fixes.sql
-- Group 2 POS Core Logic Fixes:
-- 1. table_uuid FK on orders (eliminates integer table_id name collisions)
-- 2. Void Item columns on order_items + void_order_item RPC
-- 3. Persistent Split Bill table (order_payments) + record_split_payment RPC
-- 4. Server-validated order pricing RPC (submit_table_order)
-- 5. Atomic checkout RPC (checkout_table_orders) setting paid_at + server totals
-- 6. Staff 86 / out-of-stock toggle RPC (staff_toggle_menu_availability)

-- 1. Add table_uuid to orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS table_uuid uuid REFERENCES public.tables(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_restaurant_table_uuid
  ON public.orders (restaurant_id, table_uuid);

-- 2. Add void audit columns to order_items
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS void_reason text,
  ADD COLUMN IF NOT EXISTS voided_by text,
  ADD COLUMN IF NOT EXISTS voided_at timestamptz;

-- 3. Create order_payments table for persistent split bill tracking
CREATE TABLE IF NOT EXISTS public.order_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  primary_order_id bigint NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  table_uuid uuid REFERENCES public.tables(id) ON DELETE SET NULL,
  split_index integer NOT NULL,
  split_total_parts integer NOT NULL,
  amount numeric NOT NULL,
  payment_method text NOT NULL DEFAULT 'promptpay',
  paid_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_payments_primary_order
  ON public.order_payments (primary_order_id);

ALTER TABLE public.order_payments ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'order_payments'
      AND policyname = 'order_payments_public_read'
  ) THEN
    CREATE POLICY order_payments_public_read
      ON public.order_payments
      FOR SELECT
      USING (true);
  END IF;
END $$;

-- 4. RPC: submit_table_order (Server-side price lookup + atomic order creation)
CREATE OR REPLACE FUNCTION public.submit_table_order(
  p_restaurant_id uuid,
  p_table_uuid uuid,
  p_items jsonb,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_table record;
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

  SELECT id, status INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบข้อมูลร้านค้า');
  END IF;

  IF v_rest.status IN ('pending', 'suspended') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ร้านค้ายังไม่เปิดรับออเดอร์ในขณะนี้');
  END IF;

  SELECT id, restaurant_id, table_number INTO v_table
  FROM public.tables
  WHERE id = p_table_uuid AND restaurant_id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบข้อมูลโต๊ะอาหาร');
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

        -- ค้นหาราคาบวกเพิ่มจริงจาก option_groups ของเมนูในฐานข้อมูล (ไม่เชื่อราคาจาก client)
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

  UPDATE public.tables
  SET status = 'occupied',
      occupied_at = COALESCE(occupied_at, now())
  WHERE id = p_table_uuid;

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

-- 5. RPC: checkout_table_orders (Atomic multi-round checkout + paid_at + server VAT/SC)
CREATE OR REPLACE FUNCTION public.checkout_table_orders(
  p_restaurant_id uuid,
  p_staff_token text,
  p_order_ids bigint[],
  p_table_uuid uuid DEFAULT NULL,
  p_payment_method text DEFAULT 'promptpay',
  p_payment_amount numeric DEFAULT NULL,
  p_change_amount numeric DEFAULT 0,
  p_customer_id uuid DEFAULT NULL,
  p_customer_phone text DEFAULT NULL,
  p_customer_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_primary_id bigint;
  v_secondary_ids bigint[];
  v_subtotal numeric := 0;
  v_sc numeric := 0;
  v_vat numeric := 0;
  v_grand_total numeric := 0;
  v_paid_at timestamptz := now();
BEGIN
  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบรายการออเดอร์สำหรับชำระเงิน');
  END IF;

  SELECT id, staff_token, COALESCE(service_charge_rate, 0) AS service_charge_rate, COALESCE(vat_rate, 0) AS vat_rate
  INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่');
  END IF;

  v_primary_id := p_order_ids[1];
  IF array_length(p_order_ids, 1) > 1 THEN
    v_secondary_ids := p_order_ids[2:array_length(p_order_ids, 1)];
    UPDATE public.order_items
    SET order_id = v_primary_id
    WHERE order_id = ANY(v_secondary_ids);

    UPDATE public.orders
    SET status = 'paid',
        total_amount = 0,
        subtotal = 0,
        vat_amount = 0,
        service_charge_amount = 0,
        payment_method = COALESCE(p_payment_method, 'promptpay'),
        paid_at = v_paid_at
    WHERE id = ANY(v_secondary_ids)
      AND restaurant_id = p_restaurant_id;
  END IF;

  SELECT COALESCE(SUM(quantity * price_per_item), 0)
  INTO v_subtotal
  FROM public.order_items
  WHERE order_id = v_primary_id
    AND COALESCE(status, '') <> 'cancelled';

  v_sc := ROUND((v_subtotal * v_rest.service_charge_rate) / 100.0, 2);
  v_vat := ROUND(((v_subtotal + v_sc) * v_rest.vat_rate) / 100.0, 2);
  v_grand_total := ROUND(v_subtotal + v_sc + v_vat, 2);

  UPDATE public.orders
  SET status = 'paid',
      paid_at = v_paid_at,
      subtotal = v_subtotal,
      service_charge_amount = v_sc,
      vat_amount = v_vat,
      total_amount = v_grand_total,
      payment_method = COALESCE(p_payment_method, 'promptpay'),
      payment_amount = COALESCE(p_payment_amount, v_grand_total),
      change_amount = GREATEST(0, COALESCE(p_change_amount, 0)),
      customer_id = p_customer_id,
      customer_phone = p_customer_phone,
      customer_name = p_customer_name
  WHERE id = v_primary_id
    AND restaurant_id = p_restaurant_id;

  IF p_customer_id IS NOT NULL THEN
    UPDATE public.customers
    SET total_spent = COALESCE(total_spent, 0) + v_grand_total,
        visit_count = COALESCE(visit_count, 0) + 1,
        last_visit_at = v_paid_at
    WHERE id = p_customer_id;
  END IF;

  IF p_table_uuid IS NOT NULL THEN
    UPDATE public.tables
    SET status = 'available',
        occupied_at = NULL
    WHERE id = p_table_uuid
      AND restaurant_id = p_restaurant_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'primary_order_id', v_primary_id,
    'subtotal', v_subtotal,
    'service_charge', v_sc,
    'vat', v_vat,
    'grand_total', v_grand_total,
    'paid_at', v_paid_at
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- 6. RPC: record_split_payment (Persistent split bill with mixed methods + auto-close)
CREATE OR REPLACE FUNCTION public.record_split_payment(
  p_restaurant_id uuid,
  p_staff_token text,
  p_order_ids bigint[],
  p_table_uuid uuid,
  p_split_index integer,
  p_split_total_parts integer,
  p_amount numeric,
  p_payment_method text DEFAULT 'promptpay'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rest record;
  v_primary_id bigint;
  v_paid_count integer;
  v_methods_count integer;
  v_final_method text;
  v_checkout_res jsonb;
BEGIN
  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบรายการออเดอร์สำหรับแยกบิล');
  END IF;

  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  v_primary_id := p_order_ids[1];

  -- ลบรายการแบ่งรอบเก่าถ้าจำนวนคนเปลี่ยน
  DELETE FROM public.order_payments
  WHERE primary_order_id = v_primary_id
    AND split_total_parts <> p_split_total_parts;

  IF NOT EXISTS (
    SELECT 1 FROM public.order_payments
    WHERE primary_order_id = v_primary_id
      AND split_index = p_split_index
      AND split_total_parts = p_split_total_parts
  ) THEN
    INSERT INTO public.order_payments (
      restaurant_id,
      primary_order_id,
      table_uuid,
      split_index,
      split_total_parts,
      amount,
      payment_method
    )
    VALUES (
      p_restaurant_id,
      v_primary_id,
      p_table_uuid,
      p_split_index,
      p_split_total_parts,
      GREATEST(0, COALESCE(p_amount, 0)),
      COALESCE(p_payment_method, 'promptpay')
    );
  END IF;

  SELECT COUNT(*), COUNT(DISTINCT payment_method)
  INTO v_paid_count, v_methods_count
  FROM public.order_payments
  WHERE primary_order_id = v_primary_id
    AND split_total_parts = p_split_total_parts;

  IF v_paid_count >= p_split_total_parts THEN
    IF v_methods_count > 1 THEN
      v_final_method := 'mixed';
    ELSE
      SELECT payment_method INTO v_final_method
      FROM public.order_payments
      WHERE primary_order_id = v_primary_id
      LIMIT 1;
    END IF;

    v_checkout_res := public.checkout_table_orders(
      p_restaurant_id,
      p_staff_token,
      p_order_ids,
      p_table_uuid,
      COALESCE(v_final_method, 'promptpay'),
      NULL,
      0,
      NULL,
      NULL,
      NULL
    );

    RETURN jsonb_build_object(
      'ok', true,
      'paid_count', v_paid_count,
      'is_completed', true,
      'checkout', v_checkout_res
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'paid_count', v_paid_count,
    'is_completed', false
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- 7. RPC: void_order_item (Void single item with reason & audit trail + recalculate order)
CREATE OR REPLACE FUNCTION public.void_order_item(
  p_restaurant_id uuid,
  p_staff_token text,
  p_order_item_id bigint,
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
  v_item record;
  v_remaining_count integer;
  v_new_total numeric;
BEGIN
  SELECT id, staff_token INTO v_rest
  FROM public.restaurants
  WHERE id = p_restaurant_id;

  IF NOT FOUND OR COALESCE(v_rest.staff_token, '') <> COALESCE(p_staff_token, '') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'สิทธิ์พนักงานไม่ถูกต้อง');
  END IF;

  SELECT oi.id, oi.order_id, o.status AS order_status
  INTO v_item
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE oi.id = p_order_item_id
    AND o.restaurant_id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบรายการอาหารที่ต้องการยกเลิก');
  END IF;

  IF v_item.order_status IN ('paid', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่สามารถยกเลิกรายการในบิลที่ปิดแล้วได้');
  END IF;

  UPDATE public.order_items
  SET status = 'cancelled',
      void_reason = COALESCE(NULLIF(TRIM(COALESCE(p_reason, '')), ''), 'พนักงานยกเลิกรายการ'),
      voided_by = COALESCE(NULLIF(TRIM(COALESCE(p_staff_name, '')), ''), 'พนักงาน'),
      voided_at = now()
  WHERE id = p_order_item_id;

  SELECT COUNT(*), COALESCE(SUM(quantity * price_per_item), 0)
  INTO v_remaining_count, v_new_total
  FROM public.order_items
  WHERE order_id = v_item.order_id
    AND COALESCE(status, '') <> 'cancelled';

  IF v_remaining_count = 0 THEN
    UPDATE public.orders
    SET status = 'cancelled',
        subtotal = 0,
        total_amount = 0
    WHERE id = v_item.order_id;
  ELSE
    UPDATE public.orders
    SET subtotal = v_new_total,
        total_amount = v_new_total
    WHERE id = v_item.order_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', v_item.order_id,
    'remaining_items', v_remaining_count,
    'new_order_total', v_new_total
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

-- 8. RPC: staff_toggle_menu_availability (Quick 86 / out-of-stock toggle for kitchen/cashier)
CREATE OR REPLACE FUNCTION public.staff_toggle_menu_availability(
  p_restaurant_id uuid,
  p_staff_token text,
  p_menu_item_id uuid,
  p_is_available boolean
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

  UPDATE public.menu_items
  SET is_available = COALESCE(p_is_available, false)
  WHERE id = p_menu_item_id
    AND restaurant_id = p_restaurant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ไม่พบเมนูอาหารนี้ในร้าน');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'menu_item_id', p_menu_item_id,
    'is_available', COALESCE(p_is_available, false)
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_table_order(uuid, uuid, jsonb, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_table_orders(uuid, text, bigint[], uuid, text, numeric, numeric, uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_split_payment(uuid, text, bigint[], uuid, integer, integer, numeric, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_order_item(uuid, text, bigint, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_toggle_menu_availability(uuid, text, uuid, boolean) TO anon, authenticated;
