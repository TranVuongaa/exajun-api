-- Preserve catalog labels while converting the early string format to explicit capability objects.
UPDATE registry.robot_models m SET capabilities = (
 SELECT COALESCE(jsonb_agg(CASE WHEN jsonb_typeof(item)='string' THEN
   CASE WHEN item #>> '{}'='Six axes (6-DOF)' THEN jsonb_build_object('code','joint_motion','label',item #>> '{}','axes',6)
   ELSE jsonb_build_object('code','capability_' || md5(item #>> '{}'),'label',item #>> '{}') END
 ELSE item END ORDER BY position),'[]'::jsonb)
 FROM jsonb_array_elements(m.capabilities) WITH ORDINALITY AS entries(item,position)
);
CREATE FUNCTION registry.valid_capabilities(value jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN jsonb_typeof(value)<>'array' THEN false ELSE NOT EXISTS (
 SELECT 1 FROM jsonb_array_elements(value) item WHERE jsonb_typeof(item)<>'object'
 OR COALESCE(jsonb_typeof(item->'code')<>'string' OR length(item->>'code')=0,true)
 OR COALESCE(jsonb_typeof(item->'label')<>'string' OR length(item->>'label')=0,true)
 OR (item ? 'axes' AND (jsonb_typeof(item->'axes')<>'number' OR (item->>'axes') !~ '^[1-9][0-9]*$'))
 ) END;
$$;
ALTER TABLE registry.robot_models ADD CONSTRAINT capabilities_shape CHECK (registry.valid_capabilities(capabilities));
ALTER TABLE registry.audit_events
 ADD COLUMN resource_type text NOT NULL DEFAULT 'robot',
 ADD COLUMN resource_id uuid,
 ADD COLUMN request_id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN safe_changes jsonb NOT NULL DEFAULT '{}';
