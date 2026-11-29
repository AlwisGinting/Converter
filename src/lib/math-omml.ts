import { mml2omml } from "mathml2omml";
import temml from "temml";

type Segment = { type: "text" | "math"; value: string };

const MATH_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/math";

export function splitTextAndLatex(input: string): Segment[] {
  const segments: Segment[] = [];
  const expression = /\$\$([\s\S]+?)\$\$|\$([^\n$]+?)\$/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = expression.exec(input)) !== null) {
    if (match.index > cursor) {
      segments.push({ type: "text", value: input.slice(cursor, match.index) });
    }
    segments.push({ type: "math", value: match[1] ?? match[2] });
    cursor = expression.lastIndex;
  }

  if (cursor < input.length) segments.push({ type: "text", value: input.slice(cursor) });
  if (segments.length === 0) segments.push({ type: "text", value: input });
  return segments;
}

export function textWithLatexToWordRuns(input: string): string {
  return splitTextAndLatex(input)
    .map((segment) => {
      if (segment.type === "text") return textToWordRuns(segment.value);

      try {
        const mathml = temml.renderToString(segment.value, { xml: true });
        const omml = mml2omml(mathml).replace(/^\s*<\?xml[^>]*>\s*/i, "");
        return addMathNamespace(omml);
      } catch {
        return textToWordRuns(`$${segment.value}$`);
      }
    })
    .join("");
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function textToWordRuns(value: string): string {
  return value
    .split("\n")
    .map((line, index) => {
      const breakTag = index > 0 ? "<w:br/>" : "";
      return `${breakTag}<w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`;
    })
    .join("");
}

function addMathNamespace(omml: string): string {
  if (!omml.trim()) throw new Error("MathML converter returned empty OMML.");
  if (/xmlns:m=/.test(omml)) return omml;
  return omml.replace(
    /<(m:oMath(?:Para)?)(?=[\s>])/,
    `<$1 xmlns:m="${MATH_NAMESPACE}"`,
  );
}
