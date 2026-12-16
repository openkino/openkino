import type { AnnotationAnalysisHost } from '../../../../packages/shared/domain/canvas-annotation-queue';
import { analysisActivationSchema, type AnalysisActivation } from './annotation-analysis-executor';
import type { AnnotationAnalysisStart } from '../../../../packages/shared/media/annotation-analysis-control';

/** UI approval uses the same prepared intent and stop epoch as Agent approval. */
export async function startAnnotationAnalysisWithApproval(
  host: AnnotationAnalysisHost,
  input: AnnotationAnalysisStart,
  validate: () => void,
  authorizeNonVideoGeneration: () => Promise<void>,
) {
  const request = await host.prepare(input, validate);
  await authorizeNonVideoGeneration();
  validate();
  return host.start(request, validate);
}

/** Native UI and Agent admission: exact configured model/provider, one activation. */
export function createAnnotationAnalysisHost(options: {
  config: AnnotationAnalysisHost['config'];
  requireProject: (projectId: string) => void;
  enable: (input: AnalysisActivation, validate: () => void) => ReturnType<AnnotationAnalysisHost['start']>;
  status: () => ReturnType<AnnotationAnalysisHost['status']>;
  cancel: () => ReturnType<AnnotationAnalysisHost['status']>;
}): AnnotationAnalysisHost {
  let starting = false;
  let startEpoch = 0;
  const preparedEpochs = new WeakMap<object, number>();
  const host: AnnotationAnalysisHost = {
    config: options.config,
    prepare: async (input, validate) => {
      const epoch = startEpoch;
      validate();
      options.requireProject(input?.projectId);
      const catalog = await options.config();
      validate();
      options.requireProject(input.projectId);
      if (epoch !== startEpoch) throw new Error('分析启用已取消');
      const request = analysisActivationSchema.parse({
        ...input,
        provider: catalog.provider,
        analysisVersion: 'claude-visual-v1',
      });
      if (!catalog.models.some(m => m.id === request.model)) throw new Error('模型不在当前 Claude 配置中');
      preparedEpochs.set(request, epoch);
      return request;
    },
    start: async (input, validate) => {
      validate();
      options.requireProject(input.projectId);
      if (starting || options.status()?.state === 'enabled' || options.status()?.working)
        throw new Error('已有分析任务，请先停止并等待结束');
      // A stop during Agent preflight/approval also invalidates its prepared
      // object. This identity never crosses a transport or survives restart.
      const preparedEpoch = preparedEpochs.get(input);
      if (preparedEpoch !== undefined && preparedEpoch !== startEpoch) throw new Error('分析启用已取消');
      starting = true;
      const epoch = ++startEpoch;
      const validateStart = () => {
        if (epoch !== startEpoch) throw new Error('分析启用已取消');
        validate();
      };
      try {
        const request = await host.prepare(input, validateStart);
        validateStart();
        if (
          (input.provider !== undefined && request.provider !== input.provider) ||
          (input.analysisVersion !== undefined && request.analysisVersion !== input.analysisVersion)
        )
          throw new Error('供应商配置已变化，请重新确认');
        return await options.enable(request, validateStart);
      } finally {
        starting = false;
      }
    },
    status: projectId => {
      options.requireProject(projectId);
      const state = options.status();
      return state?.projectId === projectId ? state : undefined;
    },
    stop: (projectId, runId) => {
      const state = host.status(projectId);
      if (!state || state.runId !== runId) throw new Error('分析任务已变化，请刷新状态');
      startEpoch++;
      return options.cancel();
    },
  };
  return host;
}
