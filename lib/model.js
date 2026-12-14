"use strict";

const {
  NODE_ROLES,
  NODE_SCHEMA,
  PROFILES,
  RELATION_TYPES,
} = require("./constants");

function asArray(value) {
  if (value == null || value === "") return [];
  return Array.isArray(value) ? value : [value];
}

function cleanId(value) {
  return String(value == null ? "" : value).trim();
}

function cleanText(value, fallback = "") {
  const text = String(value == null ? "" : value).trim();
  return text || fallback;
}

function normalizeRelations(value) {
  const source = value && typeof value === "object" ? value : {};
  const relations = {};
  for (const type of RELATION_TYPES) {
    relations[type] = asArray(source[type]).map(cleanId).filter(Boolean);
  }
  return relations;
}

function normalizeNode(record, index) {
  const raw = record && record.graphNode ? record.graphNode : {};
  const id = cleanId(raw.id);
  const role = cleanId(raw.role).toLowerCase();
  const fileName = cleanText(record.basename, `node-${index + 1}`);
  const parsedLevel = Number(raw.level);

  return {
    id,
    schema: cleanId(raw.schema),
    viewId: cleanId(raw.view_id || raw.viewId || record.viewId),
    role,
    expectedRole: cleanId(record.expectedRole).toLowerCase(),
    kind: cleanId(raw.kind).toLowerCase() || (role === "evidence" ? "check" : "core"),
    label: cleanText(raw.label, fileName),
    objective: cleanText(raw.objective),
    required: raw.required !== false,
    level: Number.isFinite(parsedLevel) ? Math.max(0, Math.floor(parsedLevel)) : 2,
    path: cleanText(record.path),
    basename: fileName,
    mtime: Number(record.mtime) || 0,
    revision: cleanId(record.revision || raw.revision),
    relations: normalizeRelations(raw.relations),
    interaction: raw.interaction && typeof raw.interaction === "object" ? raw.interaction : null,
    metadata: raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {},
    markdown: cleanText(record.markdown),
    source: record,
  };
}

function issue(code, message, nodeId = null, severity = "error", path = null) {
  return { code, message, nodeId, path, severity };
}

function addEdge(edges, seen, source, target, type, directed, declaredBy) {
  const pair = directed || source < target ? `${source}|${target}` : `${target}|${source}`;
  const key = `${type}|${pair}`;
  if (seen.has(key)) return;
  seen.add(key);
  edges.push({ id: key, source, target, type, directed, declaredBy });
}

function findDirectedCycle(nodes, edges, type) {
  const ids = new Set(nodes.filter((node) => node.role === "core").map((node) => node.id));
  const adjacency = new Map(Array.from(ids, (id) => [id, []]));
  for (const edge of edges) {
    if (edge.type === type && ids.has(edge.source) && ids.has(edge.target)) {
      adjacency.get(edge.source).push(edge.target);
    }
  }

  const visiting = new Set();
  const visited = new Set();
  const stack = [];

  function walk(id) {
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      return stack.slice(start).concat(id);
    }
    if (visited.has(id)) return null;
    visiting.add(id);
    stack.push(id);
    for (const next of adjacency.get(id) || []) {
      const cycle = walk(next);
      if (cycle) return cycle;
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  for (const id of ids) {
    const cycle = walk(id);
    if (cycle) return cycle;
  }
  return null;
}

function buildGraph(records, profileId = "course", options = {}) {
  const profile = PROFILES[profileId] || PROFILES.course;
  const viewId = cleanId(options.viewId);
  const nodes = [];
  const nodeById = new Map();
  const issues = [];

  (records || []).forEach((record, index) => {
    const node = normalizeNode(record, index);
    if (!node.id) {
      issues.push(issue("missing-id", `文件 ${node.path || node.basename} 缺少 graph_node.id。`, null, "error", node.path));
      return;
    }
    if (node.schema && node.schema !== NODE_SCHEMA) {
      issues.push(issue("schema", `${node.id} 使用了不支持的节点 schema：${node.schema}。`, node.id, "error", node.path));
    }
    if (!NODE_ROLES.has(node.role)) {
      issues.push(issue("role", `${node.id} 的 role 必须是 core 或 evidence。`, node.id, "error", node.path));
      return;
    }
    if (node.expectedRole && node.role !== node.expectedRole) {
      issues.push(issue("folder-role", `${node.id} 位于 ${node.expectedRole} 目录，但声明为 ${node.role}。`, node.id, "error", node.path));
    }
    if (viewId && node.viewId && node.viewId !== viewId) {
      issues.push(issue("cross-view", `${node.id} 属于图谱 ${node.viewId}，不能载入图谱 ${viewId}。`, node.id, "error", node.path));
      return;
    }
    if (nodeById.has(node.id)) {
      const first = nodeById.get(node.id);
      issues.push(issue("duplicate-id", `节点 ID ${node.id} 重复：${first.path} 与 ${node.path}。`, node.id, "error", node.path));
      return;
    }
    nodeById.set(node.id, node);
    nodes.push(node);
  });

  const labels = new Map();
  const basenames = new Map();
  for (const node of nodes) {
    if (!node.objective) {
      issues.push(issue("missing-objective", `${node.id} 缺少可独立验证的 objective。`, node.id, "warning", node.path));
    }
    for (const [code, value, registry, noun] of [
      ["duplicate-label", node.label, labels, "显示名"],
      ["duplicate-basename", node.basename, basenames, "文件名"],
    ]) {
      const key = value.toLocaleLowerCase();
      if (registry.has(key)) {
        const first = registry.get(key);
        issues.push(issue(code, `${noun}“${value}”重复：${first.path} 与 ${node.path}。`, node.id, "warning", node.path));
      } else {
        registry.set(key, node);
      }
    }
  }

  const edges = [];
  const edgeKeys = new Set();

  for (const node of nodes) {
    for (const type of RELATION_TYPES) {
      for (const targetId of node.relations[type]) {
        const target = nodeById.get(targetId);
        if (!target) {
          issues.push(issue("dangling-target", `${node.id} 的 ${type} 指向不存在的节点 ${targetId}。`, node.id, "error", node.path));
          continue;
        }
        if (target.id === node.id) {
          issues.push(issue("self-edge", `${node.id} 不能通过 ${type} 指向自己。`, node.id, "error", node.path));
          continue;
        }

        if (type === "checks") {
          if (node.role !== "evidence" || target.role !== "core") {
            issues.push(issue("checks-role", `${node.id} 的 checks 必须从 evidence 指向 core。`, node.id, "error", node.path));
            continue;
          }
          addEdge(edges, edgeKeys, node.id, target.id, type, true, node.id);
          continue;
        }

        if (node.role !== "core" || target.role !== "core") {
          issues.push(issue("core-relation-role", `${type} 只能连接 core 节点：${node.id} -> ${target.id}。`, node.id, "error", node.path));
          continue;
        }

        if (type === "requires") {
          addEdge(edges, edgeKeys, target.id, node.id, type, true, node.id);
        } else if (type === "contains") {
          addEdge(edges, edgeKeys, node.id, target.id, type, true, node.id);
        } else {
          addEdge(edges, edgeKeys, node.id, target.id, type, false, node.id);
        }
      }
    }
  }

  for (const node of nodes.filter((candidate) => candidate.role === "evidence")) {
    if (!edges.some((edge) => edge.type === "checks" && edge.source === node.id)) {
      issues.push(issue("orphan-evidence", `${profile.evidenceLabel}“${node.label}”尚未连接任何 ${profile.coreLabel}。`, node.id, "warning", node.path));
    }
  }

  for (const node of nodes.filter((candidate) => candidate.role === "core")) {
    if (!edges.some((edge) => edge.type === "checks" && edge.target === node.id)) {
      issues.push(issue("unverified-core", `${profile.coreLabel}“${node.label}”尚无 ${profile.evidenceLabel}验证。`, node.id, "warning", node.path));
    }
  }

  for (const type of ["requires", "contains"]) {
    const cycle = findDirectedCycle(nodes, edges, type);
    if (cycle) {
      issues.push(issue(`${type}-cycle`, `${type} 关系形成闭环：${cycle.join(" -> ")}。`, cycle[0], "error"));
    }
  }

  const adjacency = new Map(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    adjacency.get(edge.source).push({ edge, node: nodeById.get(edge.target) });
    adjacency.get(edge.target).push({ edge, node: nodeById.get(edge.source) });
  }

  return {
    viewId,
    profile,
    nodes,
    edges,
    issues,
    nodeById,
    adjacency,
    counts: {
      core: nodes.filter((node) => node.role === "core").length,
      evidence: nodes.filter((node) => node.role === "evidence").length,
      edges: edges.length,
      errors: issues.filter((item) => item.severity === "error").length,
      warnings: issues.filter((item) => item.severity === "warning").length,
    },
  };
}

module.exports = {
  asArray,
  buildGraph,
  cleanId,
  normalizeNode,
  normalizeRelations,
};
