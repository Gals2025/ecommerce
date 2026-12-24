-- Never rewrite inventory_movements. All existing suppliers start independently.
ALTER TABLE suppliers ADD COLUMN merged_into_id uuid REFERENCES suppliers(id),
  ADD CONSTRAINT suppliers_merge_ck CHECK (merged_into_id IS NULL OR (merged_into_id <> id AND NOT is_active));
--> statement-breakpoint
DROP INDEX suppliers_name_uidx;
--> statement-breakpoint
CREATE UNIQUE INDEX suppliers_name_uidx ON suppliers (lower(trim(name))) WHERE merged_into_id IS NULL;
--> statement-breakpoint
CREATE INDEX suppliers_merged_into_idx ON suppliers (merged_into_id);
--> statement-breakpoint
-- Match JS whitespace, including non-breaking spaces. Keep punctuation and digits.
CREATE FUNCTION supplier_trim(value text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT btrim(value, E' \t\n\r\f\013' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;
--> statement-breakpoint
CREATE FUNCTION supplier_key(value text) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT lower(translate(value, E' \t\n\r\f\013' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF', ''))
$$;
--> statement-breakpoint
-- Exactly one spelling reserves each key. Other pre-existing spellings keep
-- their independent ownership until reviewed. NULL owner needs assignment.
CREATE TABLE supplier_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  supplier_id uuid REFERENCES suppliers(id),
  reserves_key boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_alias_exact_uidx ON supplier_aliases (lower(supplier_trim(name)));
--> statement-breakpoint
CREATE UNIQUE INDEX supplier_alias_key_uidx ON supplier_aliases (supplier_key(name)) WHERE reserves_key;
--> statement-breakpoint
CREATE INDEX supplier_alias_owner_idx ON supplier_aliases (supplier_id);
--> statement-breakpoint
WITH names AS (
  SELECT supplier_trim(name) AS name, id AS owner FROM suppliers
  UNION ALL
  SELECT supplier_trim(supplier), supplier_id FROM inventory_movements
  WHERE reason IN ('STOCK_RECEIVED', 'OPENING_STOCK') AND supplier IS NOT NULL
), spellings AS (
  SELECT min(name) AS name, supplier_key(name) AS key,
    count(DISTINCT owner) AS owners, min(owner::text)::uuid AS owner
  FROM names WHERE name <> '' GROUP BY lower(name), supplier_key(name)
), keys AS (
  SELECT supplier_key(name) AS key, count(DISTINCT owner) AS owners, min(owner::text)::uuid AS owner
  FROM names GROUP BY supplier_key(name)
)
INSERT INTO supplier_aliases (name, supplier_id, reserves_key)
SELECT s.name,
  CASE WHEN s.owners = 1 THEN s.owner WHEN k.owners = 1 THEN k.owner END,
  row_number() OVER (PARTITION BY s.key ORDER BY s.name) = 1
FROM spellings s JOIN keys k USING (key);
--> statement-breakpoint
-- The unique reservation also protects concurrent inserts and direct SQL.
CREATE FUNCTION reserve_supplier_name() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.name = NEW.name THEN RETURN NEW; END IF;
  IF supplier_key(NEW.name) = '' THEN
    RAISE EXCEPTION 'Supplier name is required' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT FROM supplier_aliases WHERE lower(supplier_trim(name)) = lower(supplier_trim(NEW.name))
             AND supplier_id = NEW.id) THEN RETURN NEW; END IF;
  INSERT INTO supplier_aliases (name, supplier_id, reserves_key)
  VALUES (supplier_trim(NEW.name), NEW.id, NOT EXISTS (
    SELECT FROM supplier_aliases WHERE supplier_id = NEW.id AND supplier_key(name) = supplier_key(NEW.name)
  ));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER reserve_supplier_name AFTER INSERT OR UPDATE OF name ON suppliers
FOR EACH ROW EXECUTE FUNCTION reserve_supplier_name();
--> statement-breakpoint
-- Redirects are flattened during every merge. Only ID-less receipts use text.
CREATE VIEW supplier_receipts AS
SELECT m.id, m.variant_id, m.qty_on_hand_change, m.unit_cost, m.created_at, m.reference,
       target.id AS supplier_id, coalesce(target.name, a.name, nullif(supplier_trim(m.supplier), '')) AS supplier,
       a.id AS alias_id
FROM inventory_movements m
LEFT JOIN supplier_aliases a ON m.supplier_id IS NULL AND lower(supplier_trim(m.supplier)) = lower(supplier_trim(a.name))
LEFT JOIN suppliers original ON original.id = coalesce(m.supplier_id, a.supplier_id)
LEFT JOIN suppliers target ON target.id = coalesce(original.merged_into_id, original.id)
WHERE m.reason IN ('STOCK_RECEIVED', 'OPENING_STOCK') AND m.qty_on_hand_change > 0;
