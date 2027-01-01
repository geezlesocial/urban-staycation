function matchingOuterParentheses(value) {
  const text = value.trim();
  if (!text.startsWith("(") || !text.endsWith(")")) return false;

  let depth = 0;
  let quote = null;
  let blockCommentDepth = 0;
  let dollarQuote = null;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const next = text[index + 1];

    if (dollarQuote) {
      if (text.startsWith(dollarQuote, index)) {
        index += dollarQuote.length - 1;
        dollarQuote = null;
      }
      continue;
    }
    if (quote === "'") {
      if (character === "'" && next === "'") index += 1;
      else if (character === "\\") index += 1;
      else if (character === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (character === '"' && next === '"') index += 1;
      else if (character === '"') quote = null;
      continue;
    }
    if (blockCommentDepth > 0) {
      if (character === "/" && next === "*") {
        blockCommentDepth += 1;
        index += 1;
      } else if (character === "*" && next === "/") {
        blockCommentDepth -= 1;
        index += 1;
      }
      continue;
    }
    if (character === "-" && next === "-") {
      const end = text.indexOf("\n", index + 2);
      index = end < 0 ? text.length : end;
      continue;
    }
    if (character === "/" && next === "*") {
      blockCommentDepth = 1;
      index += 1;
      continue;
    }
    if (character === "'") {
      quote = "'";
      continue;
    }
    if (character === '"') {
      quote = '"';
      continue;
    }
    if (character === "$") {
      const delimiter = text.slice(index).match(/^\$[A-Za-z_0-9]*\$/)?.[0];
      if (delimiter) {
        dollarQuote = delimiter;
        index += delimiter.length - 1;
        continue;
      }
    }
    if (character === "(") depth += 1;
    if (character === ")") {
      depth -= 1;
      if (depth < 0) return false;
      if (depth === 0 && index !== text.length - 1) return false;
    }
  }

  return depth === 0 && quote === null && blockCommentDepth === 0 && dollarQuote === null;
}

function splitTopLevelBoolean(value, operator) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let caseDepth = 0;
  let betweenPending = false;
  let quote = null;
  let blockCommentDepth = 0;
  let dollarQuote = null;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    const next = value[index + 1];

    if (dollarQuote) {
      if (value.startsWith(dollarQuote, index)) {
        index += dollarQuote.length - 1;
        dollarQuote = null;
      }
      continue;
    }
    if (quote === "'") {
      if (character === "'" && next === "'") index += 1;
      else if (character === "\\") index += 1;
      else if (character === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (character === '"' && next === '"') index += 1;
      else if (character === '"') quote = null;
      continue;
    }
    if (blockCommentDepth > 0) {
      if (character === "/" && next === "*") {
        blockCommentDepth += 1;
        index += 1;
      } else if (character === "*" && next === "/") {
        blockCommentDepth -= 1;
        index += 1;
      }
      continue;
    }
    if (character === "-" && next === "-") {
      const end = value.indexOf("\n", index + 2);
      index = end < 0 ? value.length : end;
      continue;
    }
    if (character === "/" && next === "*") {
      blockCommentDepth = 1;
      index += 1;
      continue;
    }
    if (character === "'") {
      quote = "'";
      continue;
    }
    if (character === '"') {
      quote = '"';
      continue;
    }
    if (character === "$") {
      const delimiter = value.slice(index).match(/^\$[A-Za-z_0-9]*\$/)?.[0];
      if (delimiter) {
        dollarQuote = delimiter;
        index += delimiter.length - 1;
        continue;
      }
    }
    if (character === "(") {
      depth += 1;
      continue;
    }
    if (character === ")") {
      depth -= 1;
      if (depth < 0) throw new Error("invalid_postgres_check_definition");
      continue;
    }
    if (depth !== 0 || !/[A-Za-z_]/.test(character)) continue;

    const match = value.slice(index).match(/^[A-Za-z_][A-Za-z_0-9$]*/)?.[0];
    if (!match) continue;
    const keyword = match.toUpperCase();
    const previous = value[index - 1];
    const following = value[index + match.length];
    const hasKeywordBoundaries =
      !previous || !/[A-Za-z_0-9$]/.test(previous) ? !following || !/[A-Za-z_0-9$]/.test(following) : false;

    if (hasKeywordBoundaries && keyword === "CASE") caseDepth += 1;
    if (hasKeywordBoundaries && keyword === "END" && caseDepth > 0) caseDepth -= 1;
    if (caseDepth === 0 && hasKeywordBoundaries && keyword === "BETWEEN") betweenPending = true;
    if (caseDepth === 0 && hasKeywordBoundaries && keyword === "AND" && betweenPending) {
      betweenPending = false;
      index += match.length - 1;
      continue;
    }
    if (
      caseDepth === 0 &&
      hasKeywordBoundaries &&
      keyword === operator &&
      !betweenPending
    ) {
      parts.push(value.slice(start, index).trim());
      start = index + match.length;
    }
    index += match.length - 1;
  }

  if (parts.length === 0) return null;
  parts.push(value.slice(start).trim());
  if (parts.some((part) => part.length === 0)) throw new Error("invalid_postgres_check_definition");
  return parts;
}

function normalizeBooleanExpression(value) {
  let expression = value.trim();
  while (matchingOuterParentheses(expression)) expression = expression.slice(1, -1).trim();

  const disjunction = splitTopLevelBoolean(expression, "OR");
  if (disjunction) {
    const terms = disjunction.flatMap((part) => {
      const normalized = normalizeBooleanExpression(part);
      return Array.isArray(normalized) && normalized[0] === "OR" ? normalized[1] : [normalized];
    });
    return ["OR", terms];
  }

  const conjunction = splitTopLevelBoolean(expression, "AND");
  if (conjunction) {
    const terms = conjunction.flatMap((part) => {
      const normalized = normalizeBooleanExpression(part);
      return Array.isArray(normalized) && normalized[0] === "AND" ? normalized[1] : [normalized];
    });
    return ["AND", terms];
  }

  return ["ATOM", expression];
}

export function normalizePostgresCheckDefinition(definition) {
  if (typeof definition !== "string") throw new TypeError("constraint_definition_must_be_string");
  const check = definition.trim().match(/^CHECK\s*([\s\S]+)$/i)?.[1];
  if (!check || !matchingOuterParentheses(check)) {
    throw new Error("invalid_postgres_check_definition");
  }
  return JSON.stringify(["CHECK", normalizeBooleanExpression(check.slice(1, -1))]);
}
