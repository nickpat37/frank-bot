-- FRANK: add "Other" as a story topic (replaces "Property Law" in the bot picker)
-- Run in Supabase → SQL Editor

-- 1. Migrate any existing Property Law stories (safe if none exist)
UPDATE stories
SET topic = 'Other'
WHERE topic = 'Property Law';

-- 2. Verify
SELECT topic, count(*) AS stories
FROM stories
WHERE topic IS NOT NULL
GROUP BY topic
ORDER BY topic;

-- Note: the app topic filter lists values from published stories (stories.topic).
-- "Other" appears in the carousel filter once at least one published story uses it.
