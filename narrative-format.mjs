// narrative-format.mjs — strip internal side map + format outline for Telegram HTML

const SIDE_MAP_BLOCK =
  /\n---(?:SIDE_MAP|ANSWER_KEY|CONSEQUENCE_MAP)---[\s\S]*?---END_(?:SIDE_MAP|ANSWER_KEY|CONSEQUENCE_MAP)---\s*/;

const SECTION_HEADER = /^▸ \d+\. /;
const NODE_HEADER = /^\d+\. [A-Za-z]/;
const ENDING_HEADER = /^🏁 Ending #\d+ — /;

export function stripSideMap(text) {
  return text.replace(SIDE_MAP_BLOCK, "").trim();
}

/** @deprecated use stripSideMap */
export function stripAnswerKey(text) {
  return stripSideMap(text);
}

export function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function applyInlineMarkup(s) {
  return s
    .replace(/__([^_\n]+)__/g, "<i>$1</i>")
    .replace(/\*([^*\n]+)\*/g, "<i>$1</i>");
}

function formatLine(line, index) {
  const escaped = escapeHtml(line);
  const withMarkup = applyInlineMarkup(escaped);

  if (index === 0) return `<b>${withMarkup}</b>`;
  if (SECTION_HEADER.test(line) || NODE_HEADER.test(line) || ENDING_HEADER.test(line)) {
    return `<b>${withMarkup}</b>`;
  }
  return withMarkup;
}

/** Creator-facing outline (side map removed), formatted for Telegram HTML. */
export function formatNarrativeForTelegram(raw) {
  const display = stripSideMap(raw);
  return display
    .split("\n")
    .map((line, i) => formatLine(line, i))
    .join("\n");
}

/** Split long HTML into Telegram-safe chunks (4096 char limit). */
export function splitTelegramHtml(html, maxLen = 4096) {
  if (html.length <= maxLen) return [html];

  const sections = html.split(/\n(?=▸ \d+\. )/);
  const chunks = [];
  let current = "";

  for (const section of sections) {
    const piece = current ? `\n${section}` : section;
    if ((current + piece).length <= maxLen) {
      current += piece;
    } else {
      if (current) chunks.push(current);
      if (section.length <= maxLen) {
        current = section;
      } else {
        for (let i = 0; i < section.length; i += maxLen) {
          chunks.push(section.slice(i, i + maxLen));
        }
        current = "";
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
