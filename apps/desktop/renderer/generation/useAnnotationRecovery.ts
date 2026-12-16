import { useEffect, useRef, useState } from 'react';
import type { DoodleMark } from '../../../../packages/shared/media/image-doodle';
import type { AnnotationDraftRequest } from '../../../../packages/shared/media/image-annotation-draft';
import {
  annotationDraftMarksSchema,
  annotationMarksSignature as signature,
} from '../../../../packages/shared/media/image-annotation-draft';
import { uid } from '../canvas/ui';

/** One serialized autosave stream; never replace local edits after a CAS error. */
export function useAnnotationRecovery(
  scope: { projectId: string; nodeId: string; assetId?: string },
  initial: DoodleMark[],
  enabled: boolean,
) {
  const available = enabled && Boolean(scope.assetId && window.studio.imageAnnotationDraft);
  const [marks, setState] = useState(initial),
    latest = useRef(initial);
  const [loading, setLoading] = useState(available),
    [saving, setSaving] = useState(false),
    [error, setError] = useState('');
  const [conflict, setConflict] = useState(false),
    [recovered, setRecovered] = useState(false);
  const [versionConflict, setVersionConflict] = useState(false),
    [discarding, setDiscarding] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const ready = useRef(!available),
    alive = useRef(true),
    paused = useRef(false),
    version = useRef(0),
    saved = useRef(signature(initial));
  const flight = useRef<Promise<boolean> | undefined>(undefined),
    pending = useRef<AnnotationDraftRequest | undefined>(undefined);
  const discardFlight = useRef<Promise<boolean> | undefined>(undefined),
    pendingDiscard = useRef<AnnotationDraftRequest | undefined>(undefined);
  const failed = (cause: unknown) => {
    const message = String(cause).replace(/^Error: /, '');
    if (message.includes('标注草稿已在其他窗口或Agent中变化')) {
      ready.current = false;
      if (alive.current) setVersionConflict(true);
    }
    if (alive.current) setError(message);
  };
  const setMarks = (value: DoodleMark[]) => {
    latest.current = value;
    setState(value);
  };
  useEffect(() => {
    let cancelled = false;
    alive.current = true;
    if (!available)
      return () => {
        alive.current = false;
      };
    ready.current = false;
    setLoading(true);
    setError('');
    void window.studio.imageAnnotationDraft!({ projectId: scope.projectId, nodeId: scope.nodeId, action: 'read' })
      .then(result => {
        if (cancelled) return;
        version.current = result.version;
        setConflict(result.state === 'source_changed');
        setVersionConflict(false);
        if (result.state === 'saved' && result.marks) {
          latest.current = result.marks;
          setState(result.marks);
          saved.current = signature(result.marks);
          setRecovered(true);
        } else {
          latest.current = initial;
          setState(initial);
          saved.current = signature(initial);
          setRecovered(false);
        }
        pending.current = undefined;
        pendingDiscard.current = undefined;
        paused.current = false;
        ready.current = result.state !== 'source_changed';
        setLoading(false);
      })
      .catch(cause => {
        if (!cancelled) {
          setLoading(false);
          setError(String(cause).replace(/^Error: /, ''));
        }
      });
    return () => {
      cancelled = true;
      alive.current = false;
    };
  }, [available, scope.projectId, scope.nodeId, scope.assetId, reloadKey]);
  const flush = (): Promise<boolean> => {
    if (!available) return Promise.resolve(signature(latest.current) === signature(initial));
    if (flight.current) return flight.current;
    if (!ready.current || paused.current)
      return Promise.resolve(
        signature(latest.current) === saved.current && !pending.current && !pendingDiscard.current,
      );
    const save = async () => {
      if (alive.current) {
        setSaving(true);
        setError('');
      }
      try {
        while (pending.current || saved.current !== signature(latest.current)) {
          const request = pending.current ?? {
            projectId: scope.projectId,
            nodeId: scope.nodeId,
            action: 'save' as const,
            sourceAssetId: scope.assetId!,
            expectedDraftVersion: version.current,
            operationId: uid(),
            marks: annotationDraftMarksSchema.parse(structuredClone(latest.current)),
          };
          pending.current = request;
          const result = await window.studio.imageAnnotationDraft!(request);
          if (result.durabilityWarning) throw Error(result.durabilityWarning);
          version.current = result.version;
          saved.current = signature(request.marks!);
          pending.current = undefined;
          if (result.state === 'source_changed') {
            ready.current = false;
            if (alive.current) setConflict(true);
            return false;
          }
        }
        return true;
      } catch (cause) {
        failed(cause);
        return false;
      } finally {
        if (alive.current) setSaving(false);
      }
    };
    const operation = save();
    flight.current = operation;
    void operation.finally(() => {
      if (flight.current === operation) flight.current = undefined;
    });
    return operation;
  };
  useEffect(() => {
    if (available && !loading && !conflict && !versionConflict) void flush();
  }, [marks, loading, conflict, versionConflict, available]);
  const discard = (): Promise<boolean> => {
    if (!available) return Promise.resolve(true);
    if (discardFlight.current) return discardFlight.current;
    paused.current = true;
    const operation = (async () => {
      if (alive.current) {
        setDiscarding(true);
        setError('');
      }
      if (flight.current) await flight.current;
      try {
        // A save may have committed while its confirmation failed. Resolve that
        // exact request before choosing the tombstone version; never guess that
        // the old CAS version is still current or overwrite another writer.
        if (pending.current && !pendingDiscard.current) {
          paused.current = false;
          const confirmed = await flush();
          paused.current = true;
          if (!confirmed) return false;
        }
        const request = pendingDiscard.current ?? {
          projectId: scope.projectId,
          nodeId: scope.nodeId,
          action: 'discard' as const,
          expectedDraftVersion: version.current,
          operationId: uid(),
        };
        pendingDiscard.current = request;
        const result = await window.studio.imageAnnotationDraft!(request);
        if (result.durabilityWarning) throw Error(result.durabilityWarning);
        version.current = result.version;
        pending.current = undefined;
        pendingDiscard.current = undefined;
        return true;
      } catch (cause) {
        failed(cause);
        return false;
      } finally {
        if (alive.current) setDiscarding(false);
      }
    })();
    discardFlight.current = operation;
    void operation.finally(() => {
      if (discardFlight.current === operation) discardFlight.current = undefined;
    });
    return operation;
  };
  const reload = async (confirmed = false) => {
    if (!confirmed) return false;
    paused.current = true;
    ready.current = false;
    if (flight.current) await flight.current;
    if (discardFlight.current) await discardFlight.current;
    if (!alive.current) return false;
    setReloadKey(value => value + 1);
    return true;
  };
  return {
    marks,
    setMarks,
    available,
    loading,
    saving,
    error,
    conflict,
    versionConflict,
    recovered,
    flush,
    discard,
    blocked: available && (loading || !ready.current || discarding || Boolean(pendingDiscard.current)),
    retry: () => {
      if (versionConflict) return Promise.resolve(false);
      if (pendingDiscard.current) return discard();
      if (!ready.current) {
        if (!conflict) setReloadKey(value => value + 1);
        return Promise.resolve(false);
      }
      return flush();
    },
    reload,
  };
}
