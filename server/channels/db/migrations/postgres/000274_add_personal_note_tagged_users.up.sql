ALTER TABLE PersonalNotes ADD COLUMN IF NOT EXISTS TaggedUserIds jsonb NOT NULL DEFAULT '[]'::jsonb;
