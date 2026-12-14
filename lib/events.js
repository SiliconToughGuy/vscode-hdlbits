"use strict";

const { EVENT_SCHEMA } = require("./constants");

function compareEvents(a, b) {
  const time = String(a.timestamp || "").localeCompare(String(b.timestamp || ""));
  return time || String(a.id || "").localeCompare(String(b.id || ""));
}

function validateEvent(event) {
  const errors = [];
  const requiredText = [
    ["id", "id"],
    ["attempt_id", "attempt_id"],
    ["view_id", "view_id"],
    ["node_id", "node_id"],
    ["event_type", "event_type"],
    ["timestamp", "timestamp"],
  ];

  for (const [field, label] of requiredText) {
    if (typeof event[field] !== "string" || !event[field].trim()) errors.push(`事件缺少 ${label}。`);
  }
  if (typeof event.source_revision !== "string") errors.push("事件 source_revision 必须是字符串。");
  if (!event.target_revisions || Array.isArray(event.target_revisions) || typeof event.target_revisions !== "object") {
    errors.push("事件 target_revisions 必须是对象。");
  }
  if (event.payload == null || Array.isArray(event.payload) || typeof event.payload !== "object") {
    errors.push("事件 payload 必须是对象。");
  }
  if (event.result != null && typeof event.result !== "string") errors.push("事件 result 必须是字符串。");
  if (event.assessment != null && (Array.isArray(event.assessment) || typeof event.assessment !== "object")) {
    errors.push("事件 assessment 必须是对象或 null。");
  }
  if (event.reassesses_event_id != null && typeof event.reassesses_event_id !== "string") {
    errors.push("事件 reassesses_event_id 必须是字符串或 null。");
  }
  return errors;
}

function parseEvent(text, path = null) {
  const errors = [];
  let event = null;
  try {
    const parsed = JSON.parse(String(text || ""));
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
      errors.push({ path, message: "事件文件必须只包含一个 JSON 对象。" });
    } else if (parsed.schema !== EVENT_SCHEMA) {
      errors.push({ path, message: `不支持的事件 schema：${parsed.schema || "空"}` });
    } else {
      const validationErrors = validateEvent(parsed);
      if (validationErrors.length) {
        errors.push(...validationErrors.map((message) => ({ path, message })));
      } else {
        event = parsed;
      }
    }
  } catch (error) {
    errors.push({ path, message: error.message });
  }
  return { event, errors };
}

function parseEventFiles(records) {
  const events = [];
  const errors = [];
  for (const record of records || []) {
    const path = record && record.path ? record.path : null;
    const text = typeof record === "string" ? record : record && (record.text ?? record.content);
    const parsed = parseEvent(text, path);
    if (parsed.event) events.push(parsed.event);
    errors.push(...parsed.errors);
  }
  events.sort(compareEvents);
  return { events, errors };
}

// Kept as a compatibility boundary for callers that previously loaded one log.
function parseEventLog(text) {
  const parsed = parseEvent(text);
  return { events: parsed.event ? [parsed.event] : [], errors: parsed.errors };
}

function serializeEvent(event) {
  return `${JSON.stringify(event, null, 2)}\n`;
}

function normalizeChoice(value) {
  return String(value == null ? "" : value).trim().toUpperCase();
}

function normalizeMultiple(value) {
  const source = Array.isArray(value) ? value : String(value == null ? "" : value).split(/[\s,;，；]+/);
  return Array.from(new Set(source.map(normalizeChoice).filter(Boolean))).sort();
}

function evaluateQuestion(interaction, answer) {
  const config = interaction || {};
  const answerType = String(config.answer_type || "text").toLowerCase();
  const hasOracle = config.correct != null && String(config.correct).trim() !== "";

  if (!hasOracle || ["text", "essay"].includes(answerType)) {
    return { correct: null, result: "submitted" };
  }

  let correct = false;
  if (answerType === "multiple") {
    correct = JSON.stringify(normalizeMultiple(answer)) === JSON.stringify(normalizeMultiple(config.correct));
  } else if (answerType === "boolean") {
    const normalizeBoolean = (value) => {
      const text = String(value).trim().toLowerCase();
      if (["true", "1", "yes", "y", "对", "正确", "是", "√"].includes(text)) return true;
      if (["false", "0", "no", "n", "错", "错误", "否", "×"].includes(text)) return false;
      return null;
    };
    correct = normalizeBoolean(answer) === normalizeBoolean(config.correct);
  } else if (answerType === "number") {
    const actual = Number(answer);
    const expected = Number(config.correct);
    const tolerance = Math.max(0, Number(config.tolerance) || 0);
    correct = Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= tolerance;
  } else {
    correct = normalizeChoice(answer) === normalizeChoice(config.correct);
  }

  return { correct, result: correct ? "pass" : "fail" };
}

function createEvent({
  id,
  viewId,
  node,
  type,
  payload,
  result,
  timestamp,
  attemptId,
  targetRevisions,
  assessment,
  reassessesEventId,
}) {
  return {
    schema: EVENT_SCHEMA,
    id,
    attempt_id: attemptId || id,
    view_id: viewId,
    node_id: node.id,
    event_type: type,
    timestamp,
    source_revision: String(node.revision || ""),
    target_revisions: targetRevisions || {},
    result,
    assessment: assessment || null,
    reassesses_event_id: reassessesEventId || null,
    payload: payload || {},
  };
}

function canonicalAttemptId(event, eventById, visiting = new Set()) {
  if (!event) return "";
  if (event.reassesses_event_id && !visiting.has(event.id)) {
    visiting.add(event.id);
    const previous = eventById.get(event.reassesses_event_id);
    const inherited = canonicalAttemptId(previous, eventById, visiting);
    if (inherited) return inherited;
  }
  return String(event.attempt_id || event.id || "");
}

function distinctAttemptsByNode(events) {
  const eventById = new Map((events || []).filter((event) => event && event.id).map((event) => [event.id, event]));
  const attempts = new Map();
  for (const event of events || []) {
    if (!event || !event.node_id) continue;
    const attemptId = canonicalAttemptId(event, eventById);
    if (!attemptId) continue;
    if (!attempts.has(event.node_id)) attempts.set(event.node_id, new Set());
    attempts.get(event.node_id).add(attemptId);
  }
  return attempts;
}

function latestEventsByNode(events) {
  const latest = new Map();
  for (const event of (events || []).slice().sort(compareEvents)) {
    if (event && event.node_id) latest.set(event.node_id, event);
  }
  return latest;
}

function eventIsStale(event, node, nodeById) {
  if (!event || !node) return false;
  const sourceRevision = String(event.source_revision || "");
  const currentRevision = String(node.revision || "");
  if (sourceRevision || currentRevision) {
    if (sourceRevision !== currentRevision) return true;
  } else if (Number(event.source_mtime || 0) < Number(node.mtime || 0)) {
    return true;
  }

  for (const [targetId, recordedRevision] of Object.entries(event.target_revisions || {})) {
    const current = nodeById.get(targetId);
    if (!current || String(recordedRevision || "") !== String(current.revision || "")) return true;
  }
  if (!event.target_revisions) {
    for (const [targetId, recordedMtime] of Object.entries(event.target_mtimes || {})) {
      const current = nodeById.get(targetId);
      if (!current || Number(recordedMtime || 0) < Number(current.mtime || 0)) return true;
    }
  }
  return false;
}

function eventResult(event) {
  return String(
    event && (
      event.result
      || (event.assessment && event.assessment.result)
      || (event.payload && event.payload.assessment)
      || "submitted"
    )
  );
}

function deriveStates(graph, events) {
  const relevantEvents = (events || []).filter((event) => (
    !graph.viewId || !event.view_id || event.view_id === graph.viewId
  ));
  const latest = latestEventsByNode(relevantEvents);
  const states = new Map();
  const attempts = distinctAttemptsByNode(relevantEvents);
  const eventById = new Map(relevantEvents.filter((event) => event.id).map((event) => [event.id, event]));

  for (const node of graph.nodes.filter((candidate) => candidate.role === "evidence")) {
    const event = latest.get(node.id);
    let status = "unstarted";
    if (event) status = eventIsStale(event, node, graph.nodeById) ? "stale" : eventResult(event);
    states.set(node.id, {
      status,
      event: event || null,
      attemptId: event ? canonicalAttemptId(event, eventById) : null,
      attempts: attempts.has(node.id) ? attempts.get(node.id).size : 0,
    });
  }

  for (const node of graph.nodes.filter((candidate) => candidate.role === "core")) {
    const checks = graph.edges
      .filter((edge) => edge.type === "checks" && edge.target === node.id)
      .map((edge) => {
        const state = states.get(edge.source);
        const evidence = graph.nodeById.get(edge.source);
        return state ? { ...state, required: evidence ? evidence.required : true } : null;
      })
      .filter(Boolean);

    let status = "uncovered";
    if (checks.length) {
      const values = checks.map((item) => item.status);
      const required = checks.filter((item) => item.required);
      if (values.every((value) => value === "unstarted")) status = "unstarted";
      else if (values.some((value) => ["fail", "blocked"].includes(value))) status = "weak";
      else if (values.some((value) => value === "stale")) status = "stale";
      else if (
        (required.length && required.every((item) => item.status === "pass"))
        || (!required.length && values.some((value) => value === "pass"))
      ) {
        status = "ready";
      } else status = "partial";
    }
    states.set(node.id, {
      status,
      checks: checks.length,
      requiredChecks: checks.filter((item) => item.required).length,
    });
  }

  return states;
}

module.exports = {
  canonicalAttemptId,
  compareEvents,
  createEvent,
  deriveStates,
  distinctAttemptsByNode,
  evaluateQuestion,
  eventIsStale,
  eventResult,
  latestEventsByNode,
  normalizeChoice,
  normalizeMultiple,
  parseEvent,
  parseEventFiles,
  parseEventLog,
  serializeEvent,
  validateEvent,
};
