import { useEffect, useRef, useState } from "react";
import type { CanvasNode } from "../../../../packages/shared/ipc/types";
import type { ProductionPlan } from "../../../../packages/shared/domain/production-plan";
import { productionPlanSchema, replaceProductionPlan } from "../../../../packages/shared/domain/production-plan";
import type { Dispatch } from "../App";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { DesktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import {
  getProjectTextDraft,
  registerProjectDraft,
  releaseProjectTextDraft,
  serializeProjectDraftWrite,
} from "./draft-registry";

// Revision is the CAS token, not an editable form field. Normalize it so our own
// successful revision advance does not conflict with retained draft content.
const encode = (plan: ProductionPlan) => JSON.stringify({ ...plan, revision: 0 });
export function useProductionPlanDraft(projectId: string, node: CanvasNode, dispatch: Dispatch) {
  const t = useDesktopMessage();
  const key = `${node.id}:productionPlan`;
  const state = useRef(getProjectTextDraft(projectId, key, encode(node.productionPlan!))).current;
  const [value, setValue] = useState(state.value),
    [conflict, setConflict] = useState(state.conflict),
    [error, setError] = useState<DesktopMessage | string>();
  const latest = useRef(dispatch);
  latest.current = dispatch;
  const alive = useRef(true);
  state.setWriter((writing, base) =>
    serializeProjectDraftWrite(projectId, async () => {
      const current = await window.studio.loadProject();
      if (current.id !== projectId) return false;
      const live = current.nodes.find(item => item.id === node.id);
      if (!live?.productionPlan) {
        state.markConflict();
        return false;
      }
      if (encode(live.productionPlan) !== base) {
        state.receive(encode(live.productionPlan));
        return false;
      }
      const plan = productionPlanSchema.parse(JSON.parse(writing));
      const saved = await latest.current(replaceProductionPlan(current, node.id, live.productionPlan.revision, plan), {
        projectId,
        revision: current.revision,
      });
      return Boolean(
        saved?.nodes.find(item => item.id === node.id)?.productionPlan &&
        encode(saved.nodes.find(item => item.id === node.id)!.productionPlan!) === writing,
      );
    }),
  );
  const flush = async () => {
    const ok = await state.flush();
    if (alive.current) setError(ok ? undefined : { id: "productionPlan.draftNotSaved" });
    return ok;
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    state.receive(encode(node.productionPlan!));
  }, [node.productionPlan, state]);
  useEffect(() => {
    alive.current = true;
    const sync = () => {
      setValue(state.value);
      setConflict(state.conflict);
    };
    const unsubscribe = state.subscribe(sync);
    sync();
    const unregister = registerProjectDraft(projectId, key, () => flushRef.current());
    return () => {
      alive.current = false;
      unsubscribe();
      void flushRef.current().then(saved => {
        if (saved) {
          unregister();
          releaseProjectTextDraft(projectId, key, state);
        }
      });
    };
  }, [projectId, key, state]);
  return {
    plan: productionPlanSchema.parse(JSON.parse(value)),
    dirty: state.dirty,
    conflict,
    error: typeof error === "object" ? t(error.id, error.values) : error,
    flush,
    change: (plan: ProductionPlan) => {
      const parsed = productionPlanSchema.safeParse(plan);
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? { id: "productionPlan.invalid" });
        return;
      }
      setError(undefined);
      state.change(encode(parsed.data));
    },
    reload: () =>
      state.reload(async () => {
        const current = await window.studio.loadProject();
        if (current.id !== projectId) throw Error(t("productionPlan.projectChanged"));
        const live = current.nodes.find(item => item.id === node.id)?.productionPlan;
        if (!live) throw Error(t("productionPlan.removed"));
        return encode(live);
      }),
  };
}
