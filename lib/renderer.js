"use strict";

const {
  computeRadialLayout,
  computeSunburstLayout,
  computeTreeLayout,
} = require("./layout");

const STATUS_TOKENS = {
  uncovered: "muted",
  unstarted: "muted",
  submitted: "yellow",
  partial: "yellow",
  stale: "orange",
  weak: "red",
  fail: "red",
  blocked: "red",
  ready: "green",
  pass: "green",
};

const STATUS_LABELS = {
  uncovered: "尚无验证",
  unstarted: "尚未开始",
  submitted: "已提交",
  partial: "部分完成",
  stale: "需要复核",
  weak: "需要加强",
  fail: "未通过",
  blocked: "受阻",
  ready: "已掌握",
  pass: "已通过",
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function truncate(text, length = 20) {
  const source = String(text || "");
  return source.length > length ? `${source.slice(0, length - 1)}...` : source;
}

function sunburstRingIds(layout, nodeId, visibleIds = null) {
  const selected = layout?.segments.get(nodeId);
  if (!selected) return [];
  const visible = visibleIds instanceof Set ? visibleIds : null;
  return Array.from(layout.segments.entries())
    .filter(([id, segment]) => {
      if (visible && !visible.has(id)) return false;
      if (selected.kind === "evidence") return segment.kind === "evidence";
      return segment.kind === "core" && segment.depth === selected.depth;
    })
    .sort(([leftId, left], [rightId, right]) => {
      const leftAngle = (left.startAngle + left.endAngle) / 2;
      const rightAngle = (right.startAngle + right.endAngle) / 2;
      return leftAngle - rightAngle || leftId.localeCompare(rightId);
    })
    .map(([id]) => id);
}

function adjacentSunburstId(layout, nodeId, direction, visibleIds = null) {
  const ringIds = sunburstRingIds(layout, nodeId, visibleIds);
  if (ringIds.length <= 1) return null;
  const index = ringIds.indexOf(nodeId);
  if (index < 0) return null;
  const step = direction < 0 ? -1 : 1;
  return ringIds[(index + step + ringIds.length) % ringIds.length];
}

class GraphRenderer {
  constructor(host, callbacks = {}) {
    this.host = host;
    this.callbacks = callbacks;
    this.graph = null;
    this.states = new Map();
    this.layout = { positions: new Map(), bounds: { radius: 300 } };
    this.treeLayout = null;
    this.sunburstLayout = null;
    this.branchColors = new Map();
    this.mode = "radial";
    this.collapsed = new Set();
    this.search = "";
    this.selectedId = null;
    this.hoveredId = null;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.pointer = null;
    this.frame = null;
    this.sunburstWheelDelta = 0;
    this.sunburstWheelResetTimer = null;

    this.canvas = document.createElement("canvas");
    this.canvas.className = "ug-canvas";
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "关系图");
    this.host.appendChild(this.canvas);
    this.context = this.canvas.getContext("2d");

    this.tooltip = document.createElement("div");
    this.tooltip.className = "ug-tooltip";
    this.tooltip.setAttribute("role", "tooltip");
    this.tooltip.hidden = true;
    this.host.appendChild(this.tooltip);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.host);
    this.bindEvents();
    this.resize();
  }

  bindEvents() {
    this.onPointerDown = (event) => {
      const point = this.eventPoint(event);
      const node = this.hitNode(point.x, point.y);
      this.pointer = {
        id: event.pointerId,
        startX: point.x,
        startY: point.y,
        offsetX: this.offsetX,
        offsetY: this.offsetY,
        nodeId: node ? node.id : null,
        moved: false,
      };
      this.canvas.setPointerCapture(event.pointerId);
    };

    this.onPointerMove = (event) => {
      const point = this.eventPoint(event);
      if (this.pointer && this.pointer.id === event.pointerId) {
        const dx = point.x - this.pointer.startX;
        const dy = point.y - this.pointer.startY;
        if (Math.hypot(dx, dy) > 4) this.pointer.moved = true;
        if (!this.pointer.nodeId) {
          this.offsetX = this.pointer.offsetX + dx;
          this.offsetY = this.pointer.offsetY + dy;
          this.scheduleDraw();
        }
        return;
      }

      const node = this.hitNode(point.x, point.y);
      const nextId = node ? node.id : null;
      if (nextId !== this.hoveredId) {
        this.hoveredId = nextId;
        this.canvas.style.cursor = node ? "pointer" : "grab";
        this.updateTooltip(node, point);
        this.scheduleDraw();
      } else if (node) {
        this.updateTooltip(node, point);
      }
    };

    this.onPointerUp = (event) => {
      if (!this.pointer || this.pointer.id !== event.pointerId) return;
      const pointer = this.pointer;
      this.pointer = null;
      if (!pointer.moved && pointer.nodeId && this.graph) {
        const node = this.graph.nodeById.get(pointer.nodeId);
        this.selectNode(node || null);
      }
    };

    this.onPointerLeave = () => {
      if (!this.pointer) {
        this.hoveredId = null;
        this.tooltip.hidden = true;
        this.scheduleDraw();
      }
    };

    this.onWheel = (event) => {
      if (
        this.mode === "sunburst"
        && this.selectedId
        && this.sunburstLayout
        && !event.ctrlKey
      ) {
        event.preventDefault();
        const deltaScale = event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? Math.max(1, this.height)
            : 1;
        const delta = event.deltaY * deltaScale;
        if (!Number.isFinite(delta) || Math.abs(delta) < 0.01) return;
        this.sunburstWheelDelta += delta;
        if (this.sunburstWheelResetTimer !== null) {
          window.clearTimeout(this.sunburstWheelResetTimer);
        }
        this.sunburstWheelResetTimer = window.setTimeout(() => {
          this.sunburstWheelDelta = 0;
          this.sunburstWheelResetTimer = null;
        }, 180);
        if (Math.abs(this.sunburstWheelDelta) < 24) return;
        const direction = this.sunburstWheelDelta < 0 ? -1 : 1;
        this.sunburstWheelDelta = 0;
        this.selectAdjacentSunburst(direction);
        return;
      }

      event.preventDefault();
      const point = this.eventPoint(event);
      const before = this.screenToWorld(point.x, point.y);
      const factor = Math.exp(-event.deltaY * 0.0015);
      this.scale = clamp(this.scale * factor, this.minScale(), 4.5);
      const after = this.worldToScreen(before.x, before.y);
      this.offsetX += point.x - after.x;
      this.offsetY += point.y - after.y;
      this.scheduleDraw();
    };

    this.onDoubleClick = (event) => {
      const point = this.eventPoint(event);
      const node = this.hitNode(point.x, point.y);
      if (
        node &&
        this.mode === "tree" &&
        this.treeLayout &&
        this.treeLayout.positions.get(node.id)?.hasChildren
      ) {
        this.toggleCollapse(node.id);
        return;
      }
      if (node && this.callbacks.onOpen) this.callbacks.onOpen(node);
    };

    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("dblclick", this.onDoubleClick);
  }

  setGraph(graph, states = new Map()) {
    this.resetSunburstWheelNavigation();
    this.graph = graph;
    this.states = states;
    this.selectedId = null;
    this.hoveredId = null;
    this.recomputeLayout();
    this.updateAccessibleLabel();
    this.fit();
  }

  setMode(mode) {
    const next = mode === "sunburst" || mode === "tree" ? mode : "radial";
    if (this.mode === next) return;
    this.resetSunburstWheelNavigation();
    this.mode = next;
    this.updateAccessibleLabel();
    this.fit();
  }

  recomputeLayout() {
    if (!this.graph) return;
    this.layout = computeRadialLayout(this.graph);
    this.treeLayout = computeTreeLayout(this.graph, { collapsed: this.collapsed });
    this.sunburstLayout = computeSunburstLayout(this.graph);
  }

  toggleCollapse(nodeId) {
    if (this.mode !== "tree" || !nodeId) return;
    if (this.collapsed.has(nodeId)) this.collapsed.delete(nodeId);
    else this.collapsed.add(nodeId);
    this.treeLayout = computeTreeLayout(this.graph, { collapsed: this.collapsed });
    this.fit();
  }

  layoutBounds() {
    if (this.mode === "tree" && this.treeLayout) return this.treeLayout.bounds;
    if (this.mode === "sunburst" && this.sunburstLayout) return this.sunburstLayout.bounds;
    return this.layout.bounds;
  }

  setStates(states) {
    this.states = states || new Map();
    this.scheduleDraw();
  }

  setBranchColors(overrides = {}) {
    const entries = overrides instanceof Map ? overrides.entries() : Object.entries(overrides || {});
    this.branchColors = new Map(
      Array.from(entries)
        .map(([id, color]) => [String(id), String(color).trim().toLowerCase()])
        .filter(([, color]) => /^#[0-9a-f]{6}$/.test(color)),
    );
    this.scheduleDraw();
  }

  getSunburstBranches() {
    if (!this.sunburstLayout) return [];
    const palette = this.theme();
    return this.sunburstLayout.branches.map((branch) => ({
      ...branch,
      defaultColor: palette.branches[branch.index % palette.branches.length],
      color: this.branchColors.get(branch.id)
        || palette.branches[branch.index % palette.branches.length],
    }));
  }

  setSearch(value) {
    this.search = String(value || "").trim().toLowerCase();
    this.scheduleDraw();
  }

  minScale() {
    // 全量题目会把径向图的外环推得很远，允许它在窄窗口完整落入视口。
    return this.mode === "radial" ? 0.08 : 0.18;
  }

  selectNode(node) {
    this.resetSunburstWheelNavigation();
    this.selectedId = node ? node.id : null;
    if (this.callbacks.onSelect) this.callbacks.onSelect(node);
    this.scheduleDraw();
  }

  fit() {
    const width = Math.max(1, this.width || this.host.clientWidth);
    const height = Math.max(1, this.height || this.host.clientHeight);
    const padding = this.mode === "sunburst" ? 34 : 72;
    const radius = Math.max(160, this.layoutBounds().radius + padding);
    this.scale = clamp(Math.min(width, height) / (radius * 2), this.minScale(), 2.2);
    this.offsetX = 0;
    this.offsetY = 0;
    this.scheduleDraw();
  }

  resize() {
    const rect = this.host.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.context.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.scheduleDraw();
  }

  updateAccessibleLabel() {
    if (!this.graph) {
      this.canvas.setAttribute("aria-label", "空关系图");
      this.canvas.removeAttribute("title");
      return;
    }
    const { core, evidence, edges, errors } = this.graph.counts;
    const hint = this.mode === "sunburst"
      ? "；点击扇区后，滚轮向上逆时针、向下顺时针切换同层内容，按住 Ctrl 滚动可缩放"
      : "";
    this.canvas.setAttribute("aria-label", `关系图：核心节点 ${core}，验证节点 ${evidence}，关系 ${edges}，错误 ${errors}${hint}`);
    if (hint) this.canvas.setAttribute("title", hint.slice(1));
    else this.canvas.removeAttribute("title");
  }

  resetSunburstWheelNavigation() {
    this.sunburstWheelDelta = 0;
    if (this.sunburstWheelResetTimer !== null) {
      window.clearTimeout(this.sunburstWheelResetTimer);
      this.sunburstWheelResetTimer = null;
    }
  }

  sunburstRingNodeIds(nodeId = this.selectedId) {
    return sunburstRingIds(this.sunburstLayout, nodeId, this.visibleNodeIds());
  }

  selectAdjacentSunburst(direction) {
    if (this.mode !== "sunburst" || !this.graph || !this.selectedId) return false;
    const nextId = adjacentSunburstId(
      this.sunburstLayout,
      this.selectedId,
      direction,
      this.visibleNodeIds(),
    );
    if (!nextId) return false;
    const node = this.graph.nodeById.get(nextId);
    if (!node) return false;
    this.hoveredId = null;
    this.tooltip.hidden = true;
    this.selectNode(node);
    return true;
  }

  eventPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  worldToScreen(x, y) {
    return {
      x: this.width / 2 + this.offsetX + x * this.scale,
      y: this.height / 2 + this.offsetY + y * this.scale,
    };
  }

  screenToWorld(x, y) {
    return {
      x: (x - this.width / 2 - this.offsetX) / this.scale,
      y: (y - this.height / 2 - this.offsetY) / this.scale,
    };
  }

  nodeRadius(node) {
    return node.role === "core" ? 10 : 8;
  }

  hitNode(screenX, screenY) {
    if (!this.graph) return null;
    if (this.mode === "sunburst") return this.hitSunburst(screenX, screenY);
    if (this.mode === "tree") return this.hitTree(screenX, screenY);
    return this.hitRadial(screenX, screenY);
  }

  hitRadial(screenX, screenY) {
    const visible = this.visibleNodeIds();
    let nearest = null;
    let nearestDistance = Infinity;
    for (const node of this.graph.nodes) {
      if (!visible.has(node.id)) continue;
      const position = this.layout.positions.get(node.id);
      if (!position) continue;
      const screen = this.worldToScreen(position.x, position.y);
      const distance = Math.hypot(screen.x - screenX, screen.y - screenY);
      const radius = Math.max(14, this.nodeRadius(node) * this.scale + 7);
      if (distance <= radius && distance < nearestDistance) {
        nearest = node;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  hitTree(screenX, screenY) {
    if (!this.treeLayout) return null;
    const visible = this.visibleNodeIds();
    let nearest = null;
    let nearestDistance = Infinity;
    for (const node of this.graph.nodes) {
      if (!visible.has(node.id)) continue;
      const position = this.treeLayout.positions.get(node.id);
      if (!position) continue;
      const screen = this.worldToScreen(position.x, position.y);
      const distance = Math.hypot(screen.x - screenX, screen.y - screenY);
      const radius = Math.max(14, this.nodeRadius(node) * this.scale + 7);
      if (distance <= radius && distance < nearestDistance) {
        nearest = node;
        nearestDistance = distance;
      }
    }
    return nearest;
  }

  hitSunburst(screenX, screenY) {
    if (!this.sunburstLayout) return null;
    const world = this.screenToWorld(screenX, screenY);
    const radius = Math.hypot(world.x, world.y);
    let angle = Math.atan2(world.y, world.x);
    while (angle < -Math.PI) angle += 2 * Math.PI;
    while (angle > Math.PI) angle -= 2 * Math.PI;
    const visible = this.visibleNodeIds();
    for (const node of this.graph.nodes) {
      if (!visible.has(node.id)) continue;
      const segment = this.sunburstLayout.segments.get(node.id);
      if (!segment) continue;
      if (radius < segment.innerRadius || radius > segment.outerRadius) continue;
      const span = segment.endAngle - segment.startAngle;
      const normalized = ((angle - segment.startAngle) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      if (normalized <= span || span >= 2 * Math.PI - 1e-9) return node;
    }
    return null;
  }

  visibleNodeIds() {
    if (!this.graph) return new Set();
    if (!this.search) return new Set(this.graph.nodes.map((node) => node.id));
    const matches = this.searchMatchIds();
    for (const id of Array.from(matches)) {
      for (const neighbor of this.graph.adjacency.get(id) || []) matches.add(neighbor.node.id);
    }
    return matches;
  }

  searchMatchIds() {
    if (!this.graph || !this.search) return new Set();
    return new Set(
      this.graph.nodes
        .filter((node) => `${node.label} ${node.id} ${node.kind}`.toLowerCase().includes(this.search))
        .map((node) => node.id),
    );
  }

  updateTooltip(node, point) {
    if (!node) {
      this.tooltip.hidden = true;
      return;
    }
    const state = this.states.get(node.id);
    const status = STATUS_LABELS[state?.status] || state?.status || "尚无记录";
    if (this.mode === "sunburst") {
      const segment = this.sunburstLayout?.segments.get(node.id);
      if (segment?.kind === "core") {
        const count = this.sunburstLayout.directEvidenceOf.get(node.id)?.length || 0;
        this.tooltip.textContent = `${node.label}\n第 ${segment.depth + 1} 层 · 验证 ${count} · ${status}`;
      } else {
        this.tooltip.textContent = `${node.label}\n验证 · ${status}`;
      }
    } else {
      this.tooltip.textContent = `${node.label}\n${status}`;
    }
    this.tooltip.style.left = `${Math.min(this.width - 180, point.x + 14)}px`;
    this.tooltip.style.top = `${Math.min(this.height - 64, point.y + 14)}px`;
    this.tooltip.hidden = false;
  }

  scheduleDraw() {
    if (this.frame != null) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = null;
      this.draw();
    });
  }

  theme() {
    const style = getComputedStyle(this.host);
    const get = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    return {
      background: get("--background-primary", "#ffffff"),
      foreground: get("--text-normal", "#1f2937"),
      muted: get("--text-muted", "#64748b"),
      border: get("--background-modifier-border", "#cbd5e1"),
      core: get("--color-blue", "#2563eb"),
      evidence: get("--color-orange", "#c2410c"),
      green: get("--color-green", "#15803d"),
      yellow: get("--color-yellow", "#a16207"),
      orange: get("--color-orange", "#c2410c"),
      red: get("--color-red", "#b91c1c"),
      accent: get("--interactive-accent", "#2563eb"),
      branches: [
        get("--ug-branch-teal", "#287f78"),
        get("--ug-branch-blue", "#426da9"),
        get("--ug-branch-rose", "#a85270"),
        get("--ug-branch-amber", "#aa7128"),
        get("--ug-branch-green", "#5b8447"),
        get("--ug-branch-violet", "#80629a"),
        get("--ug-branch-rust", "#a05a42"),
        get("--ug-branch-cyan", "#3f7f96"),
      ],
    };
  }

  nodeColor(node, palette) {
    const state = this.states.get(node.id);
    const token = state ? STATUS_TOKENS[state.status] : null;
    return token && palette[token] ? palette[token] : node.role === "core" ? palette.core : palette.evidence;
  }

  sunburstCoreColor(segment, palette) {
    if (segment.branchId && this.branchColors.has(segment.branchId)) {
      return this.branchColors.get(segment.branchId);
    }
    if (segment.branchIndex < 0) return palette.muted;
    return palette.branches[segment.branchIndex % palette.branches.length];
  }

  sunburstFocusIds(nodeId) {
    const layout = this.sunburstLayout;
    const segment = layout?.segments.get(nodeId);
    if (!segment) return new Set();
    const focused = new Set([nodeId]);
    let coreId = segment.kind === "evidence" ? segment.parentId : nodeId;
    let current = coreId;
    while (current) {
      focused.add(current);
      current = layout.parentOf.get(current) || null;
    }
    if (segment.kind === "evidence" || !coreId) return focused;

    const collectBranch = (id) => {
      focused.add(id);
      for (const evidenceId of layout.directEvidenceOf.get(id) || []) focused.add(evidenceId);
      for (const childId of layout.childrenOf.get(id) || []) collectBranch(childId);
    };
    collectBranch(coreId);
    return focused;
  }

  drawArrow(context, from, to, color) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const size = 6;
    context.beginPath();
    context.moveTo(to.x, to.y);
    context.lineTo(to.x - Math.cos(angle - 0.48) * size, to.y - Math.sin(angle - 0.48) * size);
    context.lineTo(to.x - Math.cos(angle + 0.48) * size, to.y - Math.sin(angle + 0.48) * size);
    context.closePath();
    context.fillStyle = color;
    context.fill();
  }

  drawRadial() {
    const context = this.context;
    if (!context) return;
    const palette = this.theme();
    context.clearRect(0, 0, this.width, this.height);
    context.fillStyle = palette.background;
    context.fillRect(0, 0, this.width, this.height);
    if (!this.graph || this.graph.nodes.length === 0) return;

    // 画层级环向导，让「内环知识点 / 外环题目」的结构可见
    if (this.layout && Array.isArray(this.layout.rings) && this.layout.rings.length) {
      const centerX = this.width / 2 + this.offsetX;
      const centerY = this.height / 2 + this.offsetY;
      context.save();
      for (const ring of this.layout.rings) {
        context.beginPath();
        context.arc(centerX, centerY, ring.radius * this.scale, 0, Math.PI * 2);
        context.strokeStyle = palette.border;
        context.globalAlpha = 0.2;
        context.lineWidth = 1;
        if (ring.kind === "evidence") context.setLineDash([3, 5]);
        context.stroke();
        context.setLineDash([]);
      }
      context.restore();
    }

    const visible = this.visibleNodeIds();
    const searchMatches = this.searchMatchIds();
    const focusId = this.hoveredId || this.selectedId;
    const focusNeighbors = new Set(focusId ? [focusId] : []);
    if (focusId) for (const item of this.graph.adjacency.get(focusId) || []) focusNeighbors.add(item.node.id);

    for (const edge of this.graph.edges) {
      if (!visible.has(edge.source) || !visible.has(edge.target)) continue;
      const sourcePosition = this.layout.positions.get(edge.source);
      const targetPosition = this.layout.positions.get(edge.target);
      if (!sourcePosition || !targetPosition) continue;
      const source = this.worldToScreen(sourcePosition.x, sourcePosition.y);
      const target = this.worldToScreen(targetPosition.x, targetPosition.y);
      const highlighted = focusId && (edge.source === focusId || edge.target === focusId);
      context.save();
      context.globalAlpha = focusId ? (highlighted ? 0.95 : 0.1) : 0.34;
      context.strokeStyle = edge.type === "checks" ? palette.evidence : edge.type === "contrasts" ? palette.orange : palette.border;
      context.lineWidth = highlighted ? 2 : 1;
      if (edge.type === "contrasts") context.setLineDash([5, 5]);
      context.beginPath();
      context.moveTo(source.x, source.y);
      context.lineTo(target.x, target.y);
      context.stroke();
      if (edge.directed && highlighted) this.drawArrow(context, source, target, context.strokeStyle);
      context.restore();
    }

    for (const node of this.graph.nodes) {
      if (!visible.has(node.id)) continue;
      const position = this.layout.positions.get(node.id);
      if (!position) continue;
      const screen = this.worldToScreen(position.x, position.y);
      const selected = node.id === this.selectedId;
      const hovered = node.id === this.hoveredId;
      const dimmed = focusId && !focusNeighbors.has(node.id);
      const radius = Math.max(
        4,
        this.nodeRadius(node) * clamp(this.scale, 0.65, 1.5),
        node.role === "evidence" && searchMatches.has(node.id) ? 6 : 0,
      );
      context.save();
      context.globalAlpha = dimmed ? 0.18 : 1;
      context.beginPath();
      if (node.role === "core") {
        context.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      } else {
        context.rect(screen.x - radius, screen.y - radius, radius * 2, radius * 2);
      }
      context.fillStyle = this.nodeColor(node, palette);
      context.fill();
      if (selected || hovered || searchMatches.has(node.id)) {
        context.strokeStyle = selected || searchMatches.has(node.id) ? palette.accent : palette.foreground;
        context.lineWidth = selected || hovered ? 2 : 1.5;
        context.stroke();
      }

      const showLabel = selected
        || hovered
        || searchMatches.has(node.id)
        || (!focusId && node.role === "core" && this.scale >= 0.52);
      if (showLabel) {
        context.font = "500 12px system-ui, sans-serif";
        context.textAlign = "center";
        context.textBaseline = "top";
        context.fillStyle = palette.foreground;
        context.fillText(truncate(node.label), screen.x, screen.y + radius + 5);
      }
      context.restore();
    }
  }

  draw() {
    if (this.mode === "sunburst") {
      this.drawSunburst();
      return;
    }
    if (this.mode === "tree") {
      this.drawTree();
      return;
    }
    this.drawRadial();
  }

  drawTree() {
    const context = this.context;
    if (!context) return;
    const palette = this.theme();
    context.clearRect(0, 0, this.width, this.height);
    context.fillStyle = palette.background;
    context.fillRect(0, 0, this.width, this.height);
    if (!this.graph || !this.treeLayout) return;

    const visible = this.visibleNodeIds();
    const focusId = this.hoveredId || this.selectedId;
    const focusNeighbors = new Set(focusId ? [focusId] : []);
    if (focusId) for (const item of this.graph.adjacency.get(focusId) || []) focusNeighbors.add(item.node.id);

    for (const edge of this.treeLayout.edges) {
      if (!visible.has(edge.source) || !visible.has(edge.target)) continue;
      const sourcePosition = this.treeLayout.positions.get(edge.source);
      const targetPosition = this.treeLayout.positions.get(edge.target);
      if (!sourcePosition || !targetPosition) continue;
      const source = this.worldToScreen(sourcePosition.x, sourcePosition.y);
      const target = this.worldToScreen(targetPosition.x, targetPosition.y);
      const midX = (source.x + target.x) / 2;
      const highlighted = focusId && (edge.source === focusId || edge.target === focusId);
      context.save();
      context.globalAlpha = focusId ? (highlighted ? 0.95 : 0.08) : 0.32;
      context.strokeStyle = edge.type === "checks" ? palette.evidence : palette.border;
      context.lineWidth = highlighted ? 2 : 1;
      context.beginPath();
      context.moveTo(source.x, source.y);
      context.lineTo(midX, source.y);
      context.lineTo(midX, target.y);
      context.lineTo(target.x, target.y);
      context.stroke();
      context.restore();
    }

    for (const node of this.graph.nodes) {
      if (!visible.has(node.id)) continue;
      const position = this.treeLayout.positions.get(node.id);
      if (!position) continue;
      const screen = this.worldToScreen(position.x, position.y);
      const selected = node.id === this.selectedId;
      const hovered = node.id === this.hoveredId;
      const dimmed = focusId && !focusNeighbors.has(node.id);
      const radius = Math.max(4, this.nodeRadius(node) * clamp(this.scale, 0.65, 1.5));
      context.save();
      context.globalAlpha = dimmed ? 0.18 : 1;

      if (position.hasChildren) {
        const toggleX = screen.x - radius - 8;
        context.strokeStyle = palette.muted;
        context.fillStyle = palette.muted;
        context.lineWidth = 1;
        context.beginPath();
        context.arc(toggleX, screen.y, 4, 0, Math.PI * 2);
        context.stroke();
        context.beginPath();
        context.moveTo(toggleX - 2, screen.y);
        context.lineTo(toggleX + 2, screen.y);
        if (!position.collapsed) {
          context.moveTo(toggleX, screen.y - 2);
          context.lineTo(toggleX, screen.y + 2);
        }
        context.stroke();
      }

      context.beginPath();
      if (node.role === "core") {
        context.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
      } else {
        context.rect(screen.x - radius, screen.y - radius, radius * 2, radius * 2);
      }
      context.fillStyle = this.nodeColor(node, palette);
      context.fill();
      if (selected || hovered) {
        context.strokeStyle = selected ? palette.accent : palette.foreground;
        context.lineWidth = 2;
        context.stroke();
      }

      const label = truncate(node.label);
      context.font = "500 12px system-ui, sans-serif";
      context.fillStyle = palette.foreground;
      context.textBaseline = "middle";
      if (node.role === "core") {
        context.textAlign = "right";
        context.fillText(label, screen.x - radius - (position.hasChildren ? 18 : 8), screen.y);
      } else {
        context.textAlign = "left";
        context.fillText(label, screen.x + radius + 8, screen.y);
      }
      context.restore();
    }
  }

  drawSunburst() {
    const context = this.context;
    if (!context) return;
    const palette = this.theme();
    context.clearRect(0, 0, this.width, this.height);
    context.fillStyle = palette.background;
    context.fillRect(0, 0, this.width, this.height);
    if (!this.graph || !this.sunburstLayout) return;

    const centerX = this.width / 2 + this.offsetX;
    const centerY = this.height / 2 + this.offsetY;
    const visible = this.visibleNodeIds();
    const searchMatches = this.searchMatchIds();
    const focusId = this.hoveredId || this.selectedId;
    const focusBranch = focusId ? this.sunburstFocusIds(focusId) : new Set();

    for (const node of this.graph.nodes) {
      if (!visible.has(node.id)) continue;
      const segment = this.sunburstLayout.segments.get(node.id);
      if (!segment) continue;
      const selected = node.id === this.selectedId;
      const hovered = node.id === this.hoveredId;
      const dimmed = focusId && !focusBranch.has(node.id);
      context.save();
      context.globalAlpha = dimmed ? 0.12 : segment.kind === "evidence" ? 0.96 : 0.9;
      if (!this.traceSunburstSegment(context, centerX, centerY, segment)) {
        context.restore();
        continue;
      }
      context.fillStyle = segment.kind === "core"
        ? this.sunburstCoreColor(segment, palette)
        : this.nodeColor(node, palette);
      context.fill();

      // 知识扇区用分支色表达路径，外沿细条单独表达掌握状态。
      if (segment.kind === "core") {
        const statusToken = STATUS_TOKENS[this.states.get(node.id)?.status];
        if (statusToken && statusToken !== "muted" && palette[statusToken]) {
          const bandWidth = Math.min(
            (segment.outerRadius - segment.innerRadius) * 0.18,
            Math.max(3, 4 / Math.max(0.2, this.scale)),
          );
          const band = {
            ...segment,
            innerRadius: segment.outerRadius - bandWidth,
          };
          if (this.traceSunburstSegment(context, centerX, centerY, band)) {
            context.fillStyle = palette[statusToken];
            context.fill();
          }
        }
      }

      context.restore();
    }

    // 所有扇区填充完成后再画交互描边，避免后绘制的题目扇区盖住先绘制的
    // 原题描边。悬停在前、选中在后，保证选中边框始终完整且优先显示。
    const outlineIds = [];
    if (this.hoveredId && this.hoveredId !== this.selectedId) outlineIds.push(this.hoveredId);
    if (this.selectedId) outlineIds.push(this.selectedId);
    for (const nodeId of outlineIds) {
      if (!visible.has(nodeId)) continue;
      const segment = this.sunburstLayout.segments.get(nodeId);
      if (!segment) continue;
      context.save();
      if (this.traceSunburstSegment(context, centerX, centerY, segment)) {
        const selected = nodeId === this.selectedId;
        context.strokeStyle = selected ? palette.accent : palette.foreground;
        context.lineWidth = selected ? 3 : 2;
        context.stroke();
      }
      context.restore();
    }

    // 标签最后绘制，避免后画的外层扇区盖住文字。题目默认只保留色块，
    // 搜索命中（且命中数不多）时补一条外环引导线，方便定位非典型题目。
    for (const node of this.graph.nodes) {
      if (!visible.has(node.id)) continue;
      const segment = this.sunburstLayout.segments.get(node.id);
      if (!segment) continue;
      if (segment.kind === "core") {
        if (focusId && !focusBranch.has(node.id)) continue;
        this.drawSunburstLabel(context, node, segment, centerX, centerY);
      } else if (
        node.id === this.selectedId || node.id === this.hoveredId
        || (searchMatches.size > 0 && searchMatches.size <= 24 && searchMatches.has(node.id))
      ) {
        this.drawSunburstEvidenceLabel(context, node, segment, centerX, centerY, palette);
      }
    }

    const centerNode = focusId ? this.graph.nodeById.get(focusId) : null;
    this.drawSunburstCenter(context, centerX, centerY, centerNode, palette);
  }

  traceSunburstSegment(context, centerX, centerY, segment) {
    const span = segment.endAngle - segment.startAngle;
    if (span <= 1e-7) return false;
    const middleRadius = (segment.innerRadius + segment.outerRadius) / 2;
    const pixelPad = 1.25 / Math.max(1, middleRadius * this.scale);
    const anglePad = Math.min(span * 0.16, Math.max(0.0015, pixelPad));
    const startAngle = segment.startAngle + anglePad;
    const endAngle = segment.endAngle - anglePad;
    if (endAngle <= startAngle) return false;
    const inner = Math.max(0, segment.innerRadius * this.scale + 0.6);
    const outer = Math.max(inner + 1, segment.outerRadius * this.scale - 0.6);
    context.beginPath();
    context.arc(centerX, centerY, outer, startAngle, endAngle);
    context.arc(centerX, centerY, inner, endAngle, startAngle, true);
    context.closePath();
    return true;
  }

  drawSunburstLabel(context, node, segment, centerX, centerY) {
    const span = segment.endAngle - segment.startAngle;
    if (span >= Math.PI * 1.8) return;
    const radius = (segment.innerRadius + segment.outerRadius) / 2;
    const screenThickness = (segment.outerRadius - segment.innerRadius) * this.scale;
    const available = span * radius * this.scale - 10;
    if (screenThickness < 15 || available < 26) return;

    context.save();
    context.font = `${segment.depth <= 1 ? "600" : "500"} 11px system-ui, sans-serif`;
    let label = truncate(node.label, 22);
    while (label.length > 2 && context.measureText(label).width > available) {
      label = `${label.slice(0, -2)}…`;
    }
    if (label.length <= 2 || context.measureText(label).width > available) {
      context.restore();
      return;
    }

    const midAngle = (segment.startAngle + segment.endAngle) / 2;
    const labelX = centerX + Math.cos(midAngle) * radius * this.scale;
    const labelY = centerY + Math.sin(midAngle) * radius * this.scale;
    context.translate(labelX, labelY);
    let rotation = midAngle + Math.PI / 2;
    if (Math.sin(midAngle) > 0) rotation += Math.PI;
    context.rotate(rotation);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineWidth = 3;
    context.strokeStyle = "rgba(0,0,0,0.38)";
    context.strokeText(label, 0, 0);
    context.fillStyle = "#ffffff";
    context.fillText(label, 0, 0);
    context.restore();
  }

  drawSunburstEvidenceLabel(context, node, segment, centerX, centerY, palette) {
    const midAngle = (segment.startAngle + segment.endAngle) / 2;
    const outer = segment.outerRadius * this.scale;
    const directionX = Math.cos(midAngle);
    const directionY = Math.sin(midAngle);
    const anchorX = centerX + directionX * outer;
    const anchorY = centerY + directionY * outer;
    const labelRadius = outer + 16;
    let labelX = centerX + directionX * labelRadius;
    const labelY = clamp(centerY + directionY * labelRadius, 12, this.height - 12);

    context.save();
    context.font = "500 11px system-ui, sans-serif";
    const label = truncate(node.label, 28);
    const width = context.measureText(label).width;
    const rightSide = directionX >= 0;
    context.textAlign = rightSide ? "left" : "right";
    const edgePadding = 8;
    if (rightSide) labelX = Math.min(this.width - edgePadding - width, labelX);
    else labelX = Math.max(edgePadding + width, labelX);

    context.beginPath();
    context.moveTo(anchorX, anchorY);
    context.lineTo(labelX + (rightSide ? -4 : 4), labelY);
    context.strokeStyle = palette.border;
    context.globalAlpha = 0.85;
    context.lineWidth = 1;
    context.stroke();

    context.textBaseline = "middle";
    context.lineWidth = 3;
    context.strokeStyle = palette.background;
    context.strokeText(label, labelX, labelY);
    context.fillStyle = palette.foreground;
    context.fillText(label, labelX, labelY);
    context.restore();
  }

  drawSunburstCenter(context, centerX, centerY, node, palette) {
    const radius = Math.max(28, this.sunburstLayout.centerRadius * this.scale - 5);
    context.save();
    context.beginPath();
    context.arc(centerX, centerY, radius, 0, Math.PI * 2);
    context.fillStyle = palette.background;
    context.fill();
    context.strokeStyle = palette.border;
    context.lineWidth = 1.5;
    context.stroke();

    context.textAlign = "center";
    context.textBaseline = "middle";
    const maxWidth = radius * 1.65;
    if (!node) {
      context.fillStyle = palette.foreground;
      context.font = "600 12px system-ui, sans-serif";
      context.fillText("知识图谱", centerX, centerY - 14);
      context.fillStyle = palette.muted;
      context.font = "500 10px system-ui, sans-serif";
      context.fillText(`${this.graph.counts.core} 知识点`, centerX, centerY + 2);
      context.fillText(`${this.graph.counts.evidence} 验证`, centerX, centerY + 16);
      context.restore();
      return;
    }

    const segment = this.sunburstLayout.segments.get(node.id);
    const state = this.states.get(node.id);
    const status = STATUS_LABELS[state?.status] || state?.status || "尚无记录";
    context.fillStyle = palette.foreground;
    context.font = "600 11px system-ui, sans-serif";
    let label = truncate(node.label, 18);
    while (label.length > 3 && context.measureText(label).width > maxWidth) {
      label = `${label.slice(0, -2)}…`;
    }
    context.fillText(label, centerX, centerY - 7);
    context.fillStyle = palette.muted;
    context.font = "500 10px system-ui, sans-serif";
    const meta = segment?.kind === "core" ? `第 ${segment.depth + 1} 层 · ${status}` : `验证 · ${status}`;
    context.fillText(meta, centerX, centerY + 10);
    context.restore();
  }

  destroy() {
    if (this.frame != null) window.cancelAnimationFrame(this.frame);
    this.resetSunburstWheelNavigation();
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
    this.canvas.remove();
    this.tooltip.remove();
  }
}

module.exports = {
  GraphRenderer,
  STATUS_TOKENS,
  adjacentSunburstId,
  clamp,
  sunburstRingIds,
  truncate,
};
