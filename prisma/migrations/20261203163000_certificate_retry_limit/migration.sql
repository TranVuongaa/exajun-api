ALTER TABLE registry.certificate_operations
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0);
