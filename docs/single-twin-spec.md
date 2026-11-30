# 个人数字孪生架构与插件扩展规范

本文档定义 `dsh-persona-twin` 中「单人数字孪生」的目录格式、运行时边界与插件扩展接口。

## 1. 人格文件夹结构（纯人格资产，不含测试集）

每个人格一个独立本地文件夹 `<personaId>/`（真实人物语料仅留在本机，不纳入 Git）：

```text
<personaId>/
├── persona.json              # 元信息：id, displayName, revision, retriever, composer, embedding
├── core/
│   ├── bde.md                # 常驻核心认知层（B 背景与知识边界 / D 决策习惯 / E 评估红线）
│   └── history/              # 每次通过 holdout 门禁后的 BDE 版本快照（rev-001.md...）
└── episodic/                 # 混合 RAG 情景记忆卡片（一条一文件）
    ├── index.json            # 关键词 + 向量检索索引（由插件自动生成与更新）
    └── 2025-03-01-demo.md    # 单条记忆卡片（必含 eventDate 与逐字 evidence）
```

### 最小虚构示例

`persona.json`：
```json
{
  "id": "demo-engineer",
  "displayName": "林工（虚构示例）",
  "revision": 1,
  "retriever": "hybrid-rag",
  "composer": "bde-temporal-composer"
}
```

`episodic/2025-03-01-demo.md`：
```markdown
---
id: mem-202503-01
eventDate: 2025-03-01
topic: tool-pricing
sourceId: src-demo-01
tags: [效率工具, 定价]
---

### 事件与立场
讨论订阅制效率工具涨价时，认为超过心理上限就会切回开源替代方案。

### 本人原话（Evidence）
> "工具再顺手，一年涨到两千块我也肯定换开源的，没必要被一家绑死。"
```

## 2. 测试集（与人格目录完全解耦）

练习集（`train.jsonl`）与盲测集（`holdout.jsonl`）通过插件校准面板随时上传或更新，保存在插件独立的本地校准目录（`$DSH_HOME/persona-continuity/twin-evals/<personaId>/`），运行时纯对话绝不读取。

每行一条 JSON：
```json
{
  "id": "q-001",
  "sourceId": "src-holdout-01",
  "eventDate": "2025-06-10",
  "topic": "tool-pricing",
  "question": "如果常用的效率软件突然把年费翻倍，你会怎么处理？",
  "referenceAnswer": "直接找开源替代，迁过去麻烦两天也比长期被绑死强。",
  "keyPoints": {
    "stance": "拒绝溢价，转向开源替代",
    "dPath": "评估一次性迁移成本 vs 长期绑定风险",
    "eRule": "反感订阅锁定，心理价位上限明确"
  }
}
```

## 3. 运行时硬约束

- **纯聊天零工具**：数字孪生对话直接调用纯文本流，不暴露任何 tool / function calling，防止外部搜索破坏人物知识边界。
- **按话题动态联想**：每轮自动召回 3–5 条最贴题的情景记忆，携带 `eventDate` 和逐字 `evidence`；同主题多年份冲突时以最新年份为准。

## 4. 插件扩展机制

### 后端扩展（`TwinRegistry`）

外部插件可通过 `registry.use(plugin)` 注册自定义实现，支持 4 类核心扩展点 + 生命周期 Hook：

```js
export const myPlugin = {
  id: 'my-custom-twin-plugin',
  name: 'My Custom Plugin',
  version: '0.1.0',
  setup(registry) {
    registry.registerRetriever({
      id: 'my-reranker',
      name: 'Custom Reranker',
      async retrieve({ query, cards, limit, excludeSourceIds }) {
        // 返回 RecallItem[]
        return []
      },
    })
    registry.registerHook('afterRetrieve', ({ query, items }) => items)
  },
}
```

支持的扩展点：
- `registerRetriever(plugin)`：自定义混合检索 / 向量库 / 重排策略
- `registerComposer(plugin)`：自定义 BDE + 情景记忆的 Prompt 组装器
- `registerEvaluator(plugin)`：自定义评测打分维度与评审器
- `registerOptimizer(plugin)`：自定义无梯度错题诊断与补丁生成器
- `registerHook(event, handler)`：生命周期钩子（`beforeRetrieve` / `afterRetrieve` / `beforeChat` / `afterChat` / `beforeEvaluate` / `afterCalibrate`）

### 前端扩展（`window.__DshDigitalTwin__`）

外部前端插件可在数字孪生工作台注入自定义标签页：

```js
window.__DshDigitalTwin__?.registerTab({
  id: 'my-tab',
  label: '自定义面板',
  order: 50,
  render({ twinId, detail, callApi, refresh }) {
    return null
  },
})
```
