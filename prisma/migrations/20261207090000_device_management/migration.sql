BEGIN;
ALTER TABLE registry.organizations ADD COLUMN next_device_number integer NOT NULL DEFAULT 1 CHECK(next_device_number>0);
CREATE TABLE registry.devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES registry.organizations(id),
 display_id text NOT NULL, name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
 serial text NOT NULL CHECK(length(serial) BETWEEN 1 AND 100 AND serial=upper(trim(serial))),
 type text NOT NULL CHECK(type IN ('servo_drive','encoder','force_torque_sensor','camera','controller','temperature_sensor')),
 interface text NOT NULL CHECK(interface IN ('EtherCAT','BiSS-C','Ethernet','GigE','I2C')),
 capabilities text[] NOT NULL DEFAULT '{}', specs jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(specs)='array' AND jsonb_array_length(specs)<=30),
 firmware text, image_url text, lifecycle text NOT NULL DEFAULT 'active' CHECK(lifecycle IN ('active','retired')),
 observed_health text NOT NULL DEFAULT 'unknown' CHECK(observed_health IN ('healthy','warning','fault','unknown')),
 last_seen_at timestamptz, version integer NOT NULL DEFAULT 1 CHECK(version>0), is_demo boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(org_id,id), UNIQUE(org_id,serial), UNIQUE(org_id,display_id), CHECK(cardinality(capabilities)<=30)
);
CREATE INDEX devices_inventory ON registry.devices(org_id,lifecycle,type,id);
CREATE TABLE registry.robot_component_slots (
 org_id uuid NOT NULL, model_id uuid NOT NULL, slot_key text NOT NULL, label text NOT NULL, parent_slot_key text,
 allowed_types text[] NOT NULL DEFAULT '{}', allowed_interfaces text[] NOT NULL DEFAULT '{}', required_capabilities text[] NOT NULL DEFAULT '{}',
 PRIMARY KEY(org_id,model_id,slot_key), FOREIGN KEY(org_id,model_id) REFERENCES registry.robot_models(org_id,id),
 FOREIGN KEY(org_id,model_id,parent_slot_key) REFERENCES registry.robot_component_slots(org_id,model_id,slot_key),
 CHECK(parent_slot_key IS NULL OR parent_slot_key<>slot_key)
);
CREATE TABLE registry.device_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, device_id uuid NOT NULL, robot_id uuid NOT NULL,
 model_id uuid NOT NULL, slot_key text NOT NULL, assigned_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
 actor_id text NOT NULL, reason text NOT NULL,
 FOREIGN KEY(org_id,device_id) REFERENCES registry.devices(org_id,id),
 FOREIGN KEY(org_id,robot_id) REFERENCES registry.robots(org_id,id),
 FOREIGN KEY(org_id,model_id,slot_key) REFERENCES registry.robot_component_slots(org_id,model_id,slot_key),
 CHECK(ended_at IS NULL OR ended_at>=assigned_at)
);
CREATE UNIQUE INDEX device_current_assignment ON registry.device_assignments(org_id,device_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX device_slot_occupancy ON registry.device_assignments(org_id,robot_id,slot_key) WHERE ended_at IS NULL;
CREATE INDEX device_assignment_history ON registry.device_assignments(org_id,device_id,assigned_at DESC);
CREATE TABLE registry.device_services (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, device_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('calibration','preventive_check','cleaning','repair')), due_date date NOT NULL,
 status text NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','completed','cancelled')),
 performed_at timestamptz, completed_at timestamptz, cancelled_at timestamptz, notes text, reason text,
 actor_id text NOT NULL, version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(org_id,device_id) REFERENCES registry.devices(org_id,id), UNIQUE(org_id,id),
 CHECK((status='scheduled' AND completed_at IS NULL AND cancelled_at IS NULL AND performed_at IS NULL)
 OR (status='completed' AND completed_at IS NOT NULL AND performed_at IS NOT NULL AND cancelled_at IS NULL)
 OR (status='cancelled' AND cancelled_at IS NOT NULL AND completed_at IS NULL AND performed_at IS NULL))
);
CREATE INDEX device_service_due ON registry.device_services(org_id,status,due_date,id);
CREATE INDEX device_service_device ON registry.device_services(org_id,device_id,kind,status,due_date);
CREATE TABLE registry.device_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, device_id uuid NOT NULL,
 kind text NOT NULL, title text NOT NULL, url text CHECK(url IS NULL OR url LIKE 'https://%'),
 issued_on date, expires_on date, is_demo boolean NOT NULL DEFAULT false,
 FOREIGN KEY(org_id,device_id) REFERENCES registry.devices(org_id,id), CHECK(NOT is_demo OR url IS NULL)
);
CREATE INDEX device_document_device ON registry.device_documents(org_id,device_id,id);
CREATE INDEX device_audit_history ON registry.audit_events(org_id,resource_type,resource_id,occurred_at DESC,id DESC);
-- Mirror the private Registry schema: the API owner accesses tables; no public policies.
ALTER TABLE registry.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE registry.robot_component_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE registry.device_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE registry.device_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE registry.device_documents ENABLE ROW LEVEL SECURITY;
COMMIT;
