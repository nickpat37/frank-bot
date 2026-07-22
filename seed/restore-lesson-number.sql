-- Restore stories.lesson_number column (safe to re-run)
ALTER TABLE stories
ADD COLUMN IF NOT EXISTS lesson_number INTEGER;

COMMENT ON COLUMN stories.lesson_number IS 'Numeric story ID (1, 2, 3…). Assign in story-import/story-registry.json';

CREATE UNIQUE INDEX IF NOT EXISTS idx_stories_lesson_number
ON stories (lesson_number)
WHERE lesson_number IS NOT NULL;

-- Backfill from lesson_id (L04 → 4)
UPDATE stories
SET lesson_number = CAST(SUBSTRING(lesson_id FROM 2) AS INTEGER)
WHERE lesson_number IS NULL
  AND lesson_id IS NOT NULL
  AND lesson_id ~ '^L[0-9]+$';

-- Backfill from story_data JSON if present
UPDATE stories
SET lesson_number = (story_data->>'lesson_number')::INTEGER
WHERE lesson_number IS NULL
  AND story_data->>'lesson_number' IS NOT NULL
  AND (story_data->>'lesson_number') ~ '^[0-9]+$';
