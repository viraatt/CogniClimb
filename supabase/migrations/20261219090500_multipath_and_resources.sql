-- Add path title for multi-path switching and cached free resources per step.
ALTER TABLE learning_paths ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE path_steps ADD COLUMN IF NOT EXISTS resources jsonb;
