"use strict";

function polar(radius, angle) {
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

function groupBy(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

// 从 requires / checks 推导真实的抽象层次：
// - requires：前置（父）→ 依赖（子）
// - checks：知识点（父）→ 题目（叶子）
function buildHierarchy(graph) {
  const parentOf = new Map();
  const childrenOf = new Map();
  const addChild = (parentId, childId, type) => {
    if (!childrenOf.has(parentId)) childrenOf.set(parentId, []);
    const list = childrenOf.get(parentId);
    if (!list.some((entry) => entry.id === childId)) list.push({ id: childId, type });
  };

  for (const edge of graph.edges) {
    if (edge.type === "requires") {
      if (!parentOf.has(edge.target)) parentOf.set(edge.target, edge.source);
      addChild(edge.source, edge.target, "requires");
    } else if (edge.type === "checks") {
      addChild(edge.target, edge.source, "checks");
    }
  }

  const roots = graph.nodes
    .filter((node) => node.role === "core" && !parentOf.has(node.id))
    .map((node) => node.id);

  const reachable = new Set();
  const visit = (id) => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const child of childrenOf.get(id) || []) visit(child.id);
  };
  for (const root of roots) visit(root);
  for (const node of graph.nodes) {
    if (!reachable.has(node.id)) roots.push(node.id);
  }

  return { parentOf, childrenOf, roots };
}

// 只沿 requires 边求深度（内环层级）；孤立 core 用 level 兜底
function requiresDepth(graph) {
  const depth = new Map();
  const required = graph.edges.filter((edge) => edge.type === "requires");
  for (const node of graph.nodes) {
    if (node.role === "core") depth.set(node.id, 0);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of required) {
      const sourceDepth = depth.get(edge.source);
      const targetDepth = depth.get(edge.target);
      if (sourceDepth == null || targetDepth == null) continue;
      if (targetDepth < sourceDepth + 1) {
        depth.set(edge.target, sourceDepth + 1);
        changed = true;
      }
    }
  }
  // 整张图没有 requires 边时，退回手写 level 分层
  if (required.length === 0) {
    for (const node of graph.nodes) {
      if (node.role === "core") {
        depth.set(node.id, Math.max(0, Math.min(6, Number(node.level) || 0)));
      }
    }
  }
  return depth;
}

// 大纲层级（DOM 缩进树用）：只保留 core 节点，主干 = contains ∪ requires。
// 每个 core 只挑一个「主父」，消除 DAG 菱形依赖导致的重复摆放；其余前置作为
// cross-link（alsoRequires）保留。evidence 不进树，改按 checks 汇总成每个 core 的题目集。
function buildOutlineHierarchy(graph) {
  const coreIds = new Set(
    graph.nodes.filter((node) => node.role === "core").map((node) => node.id),
  );
  const nodeById = graph.nodeById;
  const depth = requiresDepth(graph);
  const labelOf = (id) => (nodeById.get(id) ? nodeById.get(id).label : id);

  const pushUnique = (map, key, value) => {
    if (!map.has(key)) map.set(key, []);
    const list = map.get(key);
    if (!list.includes(value)) list.push(value);
  };

  const containsParents = new Map(); // childId -> [parentId]（强容器关系）
  const requiresParents = new Map(); // childId -> [prereqId]（前置）
  const evidenceOf = new Map(); // coreId -> [evidenceId]
  for (const id of coreIds) evidenceOf.set(id, []);

  for (const edge of graph.edges) {
    if (edge.type === "contains" && coreIds.has(edge.source) && coreIds.has(edge.target)) {
      // contains 边方向：容器(source) -> 成员(target)
      pushUnique(containsParents, edge.target, edge.source);
    } else if (edge.type === "requires" && coreIds.has(edge.source) && coreIds.has(edge.target)) {
      // requires 边方向：前置(source) -> 依赖(target)
      pushUnique(requiresParents, edge.target, edge.source);
    } else if (edge.type === "checks" && coreIds.has(edge.target)) {
      // checks 边方向：题目(source) -> 知识点(target)
      pushUnique(evidenceOf, edge.target, edge.source);
    }
  }

  // 主父选择：优先 contains（真包含），否则取「最深的前置」（离得最近的依赖），
  // 并列时按标签排序保证确定性。前置一定比自己浅，故不会成环。
  const pickPrimary = (candidates) =>
    candidates.slice().sort((a, b) => {
      const da = depth.get(a) || 0;
      const db = depth.get(b) || 0;
      if (db !== da) return db - da;
      return labelOf(a).localeCompare(labelOf(b), "zh-CN", { numeric: true });
    })[0];

  const parentOf = new Map();
  const alsoRequires = new Map(); // childId -> [非主父的前置]
  for (const id of coreIds) {
    const cParents = containsParents.get(id) || [];
    const rParents = requiresParents.get(id) || [];
    let primary = null;
    if (cParents.length) primary = pickPrimary(cParents);
    else if (rParents.length) primary = pickPrimary(rParents);
    parentOf.set(id, primary || null);
    const extras = rParents.filter((pid) => pid !== primary);
    if (extras.length) alsoRequires.set(id, extras);
  }

  // 断环兜底：若跨 contains/requires 意外形成环，沿主父链回溯遇重复即提为 root
  for (const id of coreIds) {
    const seen = new Set();
    let cur = id;
    while (cur != null) {
      if (seen.has(cur)) {
        parentOf.set(cur, null);
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur) || null;
    }
  }

  const childrenOf = new Map();
  for (const id of coreIds) childrenOf.set(id, []);
  const roots = [];
  for (const id of coreIds) {
    const primary = parentOf.get(id);
    if (primary && childrenOf.has(primary)) childrenOf.get(primary).push(id);
    else roots.push(id);
  }

  const compare = (a, b) => {
    const da = depth.get(a) || 0;
    const db = depth.get(b) || 0;
    if (da !== db) return da - db;
    return labelOf(a).localeCompare(labelOf(b), "zh-CN", { numeric: true });
  };
  for (const list of childrenOf.values()) list.sort(compare);
  roots.sort(compare);

  return { roots, childrenOf, parentOf, alsoRequires, evidenceOf, depth };
}

function computeRadialLayout(graph, options = {}) {
  const spacing = Math.max(24, Number(options.nodeSpacing) || 52);
  const coreNodes = graph.nodes.filter((node) => node.role === "core");
  const evidenceNodes = graph.nodes.filter((node) => node.role === "evidence");
  const positions = new Map();
  const rings = [];
  const depth = requiresDepth(graph);
  const hierarchy = buildHierarchy(graph);
  const { childrenOf, roots } = hierarchy;

  // 子树叶子数：evidence 是叶子，core 的叶子数是其子树叶子总和
  const leafCount = new Map();
  const countLeaves = (id) => {
    const children = childrenOf.get(id) || [];
    if (children.length === 0) {
      leafCount.set(id, 1);
      return 1;
    }
    let total = 0;
    for (const child of children) total += countLeaves(child.id);
    leafCount.set(id, total);
    return total;
  };
  for (const root of roots) countLeaves(root);

  // 环半径：core 按 requires 深度分层，evidence 统一最外环
  const levels = groupBy(coreNodes, (node) => Math.max(0, Math.min(8, depth.get(node.id) || 0)));
  const orderedLevels = Array.from(levels.keys()).sort((a, b) => a - b);
  let coreOuterRadius = 0;
  const levelRadius = new Map();
  orderedLevels.forEach((level, levelIndex) => {
    const nodes = levels.get(level).slice().sort((a, b) => a.label.localeCompare(b.label, "zh"));
    const minimumRadius = 88 + levelIndex * 92;
    const circumferenceRadius = (nodes.length * spacing) / (2 * Math.PI);
    const radius = Math.max(minimumRadius, circumferenceRadius);
    levelRadius.set(level, radius);
    coreOuterRadius = Math.max(coreOuterRadius, radius);
    rings.push({ radius, kind: "core", level });
  });
  const evidenceRadius = Math.max(coreOuterRadius + 150, (evidenceNodes.length * spacing) / (2 * Math.PI), 300);
  rings.push({ radius: evidenceRadius, kind: "evidence" });

  // 层次化角度分配：父扇区按叶子数分给子节点，每条分支各占一段连续扇区，
  // 子节点（前置依赖 + 题目）都对称地落在父节点扇区内
  const sectors = new Map();
  const assignSector = (id, start, end) => {
    sectors.set(id, { start, end, angle: (start + end) / 2 });
    const branches = (childrenOf.get(id) || []).filter((child) => child.type === "requires");
    if (branches.length === 0) return;
    const ordered = branches
      .slice()
      .sort((a, b) => (leafCount.get(b.id) || 1) - (leafCount.get(a.id) || 1));
    const total = ordered.reduce((sum, child) => sum + (leafCount.get(child.id) || 1), 0);
    let angle = start;
    for (const child of ordered) {
      const span = ((end - start) * (leafCount.get(child.id) || 1)) / Math.max(1, total);
      assignSector(child.id, angle, angle + span);
      angle += span;
    }
  };
  const rootTotal = roots.reduce((sum, root) => sum + (leafCount.get(root) || 1), 0);
  let rootAngle = -Math.PI / 2;
  for (const root of roots) {
    const span = ((2 * Math.PI) * (leafCount.get(root) || 1)) / Math.max(1, rootTotal);
    assignSector(root, rootAngle, rootAngle + span);
    rootAngle += span;
  }

  for (const node of coreNodes) {
    const sector = sectors.get(node.id);
    const level = Math.max(0, Math.min(8, depth.get(node.id) || 0));
    const radius = levelRadius.get(level) || 0;
    const angle = sector ? sector.angle : -Math.PI / 2;
    positions.set(node.id, { ...polar(radius, angle), ring: "core", level, angle });
  }
  // 题目围绕它考查的知识点角度左右对称分布，不参与上面分支扇区的划分
  const evidenceByCore = new Map();
  for (const edge of graph.edges) {
    if (edge.type !== "checks") continue;
    if (!evidenceByCore.has(edge.target)) evidenceByCore.set(edge.target, []);
    evidenceByCore.get(edge.target).push(edge.source);
  }
  const angleGap = Math.max(0.1, spacing / evidenceRadius);
  const placedEvidence = new Set();
  for (const [coreId, evidenceIds] of evidenceByCore) {
    const sector = sectors.get(coreId);
    if (!sector) continue;
    const count = evidenceIds.length;
    const halfWidth = Math.min(sector.angle - sector.start, sector.end - sector.angle);
    // 题目均匀铺满所属扇区，且围绕知识点角度左右对称
    const spread = (halfWidth * (count - 1)) / Math.max(1, count);
    evidenceIds.forEach((evidenceId, index) => {
      const offset = count === 1 ? 0 : -spread + (2 * spread * index) / (count - 1);
      const angle = sector.angle + offset;
      positions.set(evidenceId, { ...polar(evidenceRadius, angle), ring: "evidence", level: 0, angle });
      placedEvidence.add(evidenceId);
    });
  }
  // 全局去重叠：按角度排序，太近的向后顺移，保证最小间隔
  const placed = evidenceNodes.filter((node) => placedEvidence.has(node.id));
  placed.sort((a, b) => positions.get(a.id).angle - positions.get(b.id).angle);
  for (let index = 0; index < placed.length; index += 1) {
    const previous = placed[(index + placed.length - 1) % placed.length];
    const currentAngle = positions.get(placed[index].id).angle;
    const previousAngle = positions.get(previous.id).angle;
    let gap = currentAngle - previousAngle;
    while (gap < 0) gap += 2 * Math.PI;
    if (gap < angleGap) {
      const angle = previousAngle + angleGap;
      positions.set(placed[index].id, { ...polar(evidenceRadius, angle), ring: "evidence", level: 0, angle });
    }
  }
  const orphanEvidence = evidenceNodes.filter((node) => !placedEvidence.has(node.id));
  orphanEvidence.forEach((node, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / Math.max(1, orphanEvidence.length);
    positions.set(node.id, { ...polar(evidenceRadius, angle), ring: "evidence", level: 0, angle });
  });

  const radius = evidenceNodes.length ? evidenceRadius : Math.max(coreOuterRadius, 180);
  return {
    positions,
    rings,
    bounds: { minX: -radius, minY: -radius, maxX: radius, maxY: radius, radius },
  };
}

// 树视图：前置/考查构成父子，叶子沿 y 轴排开，支持折叠
function computeTreeLayout(graph, options = {}) {
  const hierarchy = buildHierarchy(graph);
  const { childrenOf, roots } = hierarchy;
  const collapsed = options.collapsed instanceof Set ? options.collapsed : new Set();
  const nodeSpacing = Math.max(22, Number(options.nodeSpacing) || 46);
  const depthSpacing = Math.max(120, Number(options.depthSpacing) || 150);

  const positions = new Map();
  const edges = [];
  let cursor = 0;

  const place = (id, depth) => {
    const children = childrenOf.get(id) || [];
    if (collapsed.has(id) || children.length === 0) {
      positions.set(id, {
        x: depth * depthSpacing,
        y: cursor * nodeSpacing,
        hasChildren: children.length > 0,
        collapsed: collapsed.has(id),
      });
      cursor += 1;
      return;
    }
    for (const child of children) {
      place(child.id, depth + 1);
      edges.push({ source: id, target: child.id, type: child.type });
    }
    const childYs = children.map((child) => positions.get(child.id).y);
    positions.set(id, {
      x: depth * depthSpacing,
      y: (Math.min(...childYs) + Math.max(...childYs)) / 2,
      hasChildren: true,
      collapsed: false,
    });
  };

  for (const root of roots) place(root, 0);

  const values = Array.from(positions.values());
  const minX = values.length ? Math.min(...values.map((position) => position.x)) : 0;
  const maxX = values.length ? Math.max(...values.map((position) => position.x)) : 0;
  const minY = values.length ? Math.min(...values.map((position) => position.y)) : 0;
  const maxY = values.length ? Math.max(...values.map((position) => position.y)) : 0;
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  for (const position of values) {
    position.x -= centerX;
    position.y -= centerY;
  }

  const width = Math.max(maxX - minX, 240);
  const height = Math.max(maxY - minY, 240);
  return {
    positions,
    edges,
    roots,
    bounds: {
      minX: -width / 2,
      minY: -height / 2,
      maxX: width / 2,
      maxY: height / 2,
      radius: Math.max(width, height) / 2,
    },
  };
}

// 旭日图：知识点按唯一主父组成连续学习路径，验证题统一放在最外环。
// 验证题参与所属知识分支的权重分配，但不再混进知识层级深度。
function computeSunburstLayout(graph, options = {}) {
  const hierarchy = buildOutlineHierarchy(graph);
  const { childrenOf, roots, parentOf, depth } = hierarchy;
  const centerRadius = Math.max(48, Number(options.centerRadius) || 72);
  const coreRingWidth = Math.max(36, Number(options.coreRingWidth) || 50);
  const evidenceRingWidth = Math.max(18, Number(options.evidenceRingWidth) || 28);
  const nodeById = graph.nodeById;
  const labelOf = (id) => (nodeById.get(id) ? nodeById.get(id).label : id);

  const compareIds = (left, right) =>
    labelOf(left).localeCompare(labelOf(right), "zh-CN", { numeric: true });

  // 一道验证题可以 checks 多个知识点。旭日图只摆一次：取依赖深度最深的
  // 知识点作为视觉归属，并列时按名称排序保证结果稳定。
  const checkTargets = new Map();
  for (const edge of graph.edges) {
    if (edge.type !== "checks" || !parentOf.has(edge.target)) continue;
    if (!checkTargets.has(edge.source)) checkTargets.set(edge.source, []);
    if (!checkTargets.get(edge.source).includes(edge.target)) {
      checkTargets.get(edge.source).push(edge.target);
    }
  }

  const primaryCoreOfEvidence = new Map();
  const directEvidenceOf = new Map(Array.from(parentOf.keys(), (id) => [id, []]));
  const orphanEvidence = [];
  for (const node of graph.nodes.filter((candidate) => candidate.role === "evidence")) {
    const targets = (checkTargets.get(node.id) || []).slice().sort((left, right) => {
      const depthDifference = (depth.get(right) || 0) - (depth.get(left) || 0);
      return depthDifference || compareIds(left, right);
    });
    const targetId = targets[0] || null;
    primaryCoreOfEvidence.set(node.id, targetId);
    if (targetId && directEvidenceOf.has(targetId)) directEvidenceOf.get(targetId).push(node.id);
    else orphanEvidence.push(node.id);
  }
  for (const evidenceIds of directEvidenceOf.values()) evidenceIds.sort(compareIds);
  orphanEvidence.sort(compareIds);

  // 子树权重 = 本节点直接验证题数 + 子知识分支权重。没有子项的知识点仍占一份，
  // 这样“尚无验证”的叶子不会从旭日图中消失。
  const subtreeWeight = new Map();
  const countWeight = (id) => {
    const evidenceWeight = (directEvidenceOf.get(id) || []).length;
    const childWeight = (childrenOf.get(id) || [])
      .reduce((sum, childId) => sum + countWeight(childId), 0);
    const total = Math.max(1, evidenceWeight + childWeight);
    subtreeWeight.set(id, total);
    return total;
  };
  for (const root of roots) countWeight(root);

  // 单根图谱用根节点作总览，第一层分支开始着色；多根图谱则每个根是一支。
  const branchIds = roots.length === 1 && (childrenOf.get(roots[0]) || []).length
    ? childrenOf.get(roots[0]).slice()
    : roots.slice();
  const branchIndex = new Map(branchIds.map((id, index) => [id, index]));
  const branches = branchIds.map((id, index) => ({ id, label: labelOf(id), index }));

  const segments = new Map();
  const pendingEvidence = [];
  let maxCoreDepth = -1;
  const assignCore = (
    id,
    startAngle,
    endAngle,
    coreDepth,
    inheritedBranchId = null,
    inheritedBranchIndex = -1,
  ) => {
    const ownBranchId = branchIndex.has(id) ? id : inheritedBranchId;
    let ownBranchIndex = inheritedBranchIndex;
    if (branchIndex.has(id)) ownBranchIndex = branchIndex.get(id);
    maxCoreDepth = Math.max(maxCoreDepth, coreDepth);
    segments.set(id, {
      startAngle,
      endAngle,
      innerRadius: centerRadius + coreDepth * coreRingWidth,
      outerRadius: centerRadius + (coreDepth + 1) * coreRingWidth,
      depth: coreDepth,
      kind: "core",
      parentId: parentOf.get(id) || null,
      branchId: ownBranchId,
      branchIndex: ownBranchIndex,
    });

    const total = subtreeWeight.get(id) || 1;
    const fullSpan = endAngle - startAngle;
    let angle = startAngle;
    const evidenceIds = directEvidenceOf.get(id) || [];
    for (const evidenceId of evidenceIds) {
      const span = fullSpan / total;
      pendingEvidence.push({
        id: evidenceId,
        startAngle: angle,
        endAngle: angle + span,
        targetId: id,
        branchId: ownBranchId,
        branchIndex: ownBranchIndex,
      });
      angle += span;
    }
    for (const childId of childrenOf.get(id) || []) {
      const span = (fullSpan * (subtreeWeight.get(childId) || 1)) / total;
      assignCore(childId, angle, angle + span, coreDepth + 1, ownBranchId, ownBranchIndex);
      angle += span;
    }
  };

  const rootWeight = roots.reduce((sum, root) => sum + (subtreeWeight.get(root) || 1), 0);
  const totalWeight = Math.max(1, rootWeight + orphanEvidence.length);
  let angle = -Math.PI / 2;
  for (const root of roots) {
    const span = (2 * Math.PI * (subtreeWeight.get(root) || 1)) / totalWeight;
    assignCore(root, angle, angle + span, 0);
    angle += span;
  }
  for (const evidenceId of orphanEvidence) {
    const span = (2 * Math.PI) / totalWeight;
    pendingEvidence.push({
      id: evidenceId,
      startAngle: angle,
      endAngle: angle + span,
      targetId: null,
      branchId: null,
      branchIndex: -1,
    });
    angle += span;
  }

  const evidenceInnerRadius = centerRadius + Math.max(0, maxCoreDepth + 1) * coreRingWidth + 8;
  const evidenceOuterRadius = evidenceInnerRadius + evidenceRingWidth;
  for (const evidence of pendingEvidence) {
    segments.set(evidence.id, {
      startAngle: evidence.startAngle,
      endAngle: evidence.endAngle,
      innerRadius: evidenceInnerRadius,
      outerRadius: evidenceOuterRadius,
      depth: maxCoreDepth + 1,
      kind: "evidence",
      parentId: evidence.targetId,
      branchId: evidence.branchId,
      branchIndex: evidence.branchIndex,
    });
  }

  const outerRadius = pendingEvidence.length
    ? evidenceOuterRadius
    : centerRadius + Math.max(0, maxCoreDepth + 1) * coreRingWidth;
  return {
    segments,
    roots,
    childrenOf,
    parentOf,
    primaryCoreOfEvidence,
    directEvidenceOf,
    subtreeWeight,
    centerRadius,
    coreRingWidth,
    evidenceInnerRadius,
    evidenceOuterRadius,
    maxCoreDepth,
    branches,
    branchCount: Math.max(1, branchIds.length),
    bounds: {
      minX: -outerRadius,
      minY: -outerRadius,
      maxX: outerRadius,
      maxY: outerRadius,
      radius: outerRadius,
    },
  };
}

module.exports = {
  buildHierarchy,
  buildOutlineHierarchy,
  computeRadialLayout,
  computeSunburstLayout,
  computeTreeLayout,
  groupBy,
  polar,
  requiresDepth,
};
