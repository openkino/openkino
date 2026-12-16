import { parentPort } from "node:worker_threads";
import { createHash } from "node:crypto";
import { CanvasQueryIndex } from "../../../../packages/shared/domain/canvas-query-engine";
import { CanvasQueryError, parseCanvasQuery, type QueryData } from "../../../../packages/shared/domain/canvas-query";
const indexes = new Map<string, { index: CanvasQueryIndex; fingerprints: Map<string, string> }>();
parentPort!.on("message", message => {
  try {
    if (message.type === "sync") {
      const data = message.data as QueryData;
      const entry = indexes.get(data.id);
      if (entry) {
        entry.index.update(data);
        entry.fingerprints.clear();
      } else indexes.set(data.id, { index: new CanvasQueryIndex(data), fingerprints: new Map() });
      while (indexes.size > 4) indexes.delete(indexes.keys().next().value!);
      return;
    }
    const entry = indexes.get(message.projectId);
    if (!entry || entry.index.data.revision !== message.revision)
      throw new CanvasQueryError("INDEX_NOT_READY", "索引版本不匹配，请重新查询");
    indexes.delete(message.projectId);
    indexes.set(message.projectId, entry);
    const query = parseCanvasQuery(message.query),
      started = performance.now(),
      maxTime = query.budget?.timeMs ?? 2000;
    const guard = () => {
      if (performance.now() - started > maxTime)
        throw new CanvasQueryError("BUDGET_EXCEEDED", "查询及内容指纹预算耗尽，请缩小查询范围", "narrow_query");
    };
    const result = entry.index.evaluate(query);
    result.fingerprints = Object.create(null);
    for (const item of result.items) {
      guard();
      const key = `${item.entity}:${item.id}`;
      let fingerprint = entry.fingerprints.get(key);
      if (!fingerprint) {
        fingerprint = createHash("sha256")
          .update(item.entity === "node" ? entry.index.fingerprintData(String(item.id)) : JSON.stringify(item))
          .digest("hex");
        entry.fingerprints.set(key, fingerprint);
      } else {
        entry.fingerprints.delete(key);
        entry.fingerprints.set(key, fingerprint);
      }
      if (entry.fingerprints.size > 20000) entry.fingerprints.delete(entry.fingerprints.keys().next().value!);
      result.fingerprints![String(item.id)] = fingerprint;
    }
    guard();
    parentPort!.postMessage({ id: message.id, result });
  } catch (error) {
    parentPort!.postMessage({
      id: message.id,
      error: {
        code: error instanceof CanvasQueryError ? error.code : "INDEX_NOT_READY",
        message: error instanceof CanvasQueryError ? error.message : "查询执行失败，请重新查询",
      },
    });
  }
});
