"use strict";

const VIEW_SCHEMA = "universal-graph/view@1";
const NODE_SCHEMA = "universal-graph/node@1";
const EVENT_SCHEMA = "universal-graph/event@1";

const NODE_ROLES = new Set(["core", "evidence"]);
const RELATION_TYPES = ["requires", "contains", "contrasts", "checks"];

const PROFILES = {
  course: {
    id: "course",
    label: "课程",
    coreLabel: "知识点",
    evidenceLabel: "题目 / 实验",
    relationLabels: {
      requires: "前置",
      contains: "包含",
      contrasts: "易混",
      checks: "考查",
    },
    coreKinds: ["concept", "principle", "method"],
    evidenceKinds: ["question", "exercise", "experiment"],
  },
  project: {
    id: "project",
    label: "工程",
    coreLabel: "模块 / 能力 / 决策",
    evidenceLabel: "任务 / 测试 / 产物",
    relationLabels: {
      requires: "依赖",
      contains: "组成",
      contrasts: "冲突 / 备选",
      checks: "验证",
    },
    coreKinds: ["module", "capability", "requirement", "decision"],
    evidenceKinds: ["task", "test", "artifact", "review"],
  },
};

const RESERVED_DECOMPOSE_HEADINGS = new Set([
  "题干",
  "选项",
  "答案",
  "参考答案",
  "解析",
  "评分要点",
  "作答记录",
]);

module.exports = {
  EVENT_SCHEMA,
  NODE_ROLES,
  NODE_SCHEMA,
  PROFILES,
  RELATION_TYPES,
  RESERVED_DECOMPOSE_HEADINGS,
  VIEW_SCHEMA,
};
