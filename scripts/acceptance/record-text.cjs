const path = require('node:path');
// Use the production job admission, timeline and provider prompt. Only the
// terminal CLI is offline. Never run an unknown route, even in diagnostics.
module.exports = async ({ bundle, store, dir, api, o, status, node, args }) => {
  if (node.kind !== 'text' || node.config.provider !== 'local_cli' || !api.localTextCliOf(node.config.model))
    throw Error('No offline route');
  const { GenerationService } = require(path.resolve(bundle));
  const service = new GenerationService(store, dir);
  globalThis.offlineText = {
    status,
    async run(cli, request) {
      request.beforeSubmit();
      const job = store.current.tasks.find(t => t.id === request.taskId);
      o.jobs.push({
        at: Date.now(),
        args,
        cli,
        task: request.taskId,
        config: job.config,
        prompt: request.prompt,
        references: job.inputReferences,
      });
      return { model: 'offline', requestId: request.taskId, text: 'Offline text result' };
    },
  };
  const job = await service.generate(node.id, true);
  for (let n = 0; n < 150; n++) {
    const live = store.current.tasks.find(t => t.id === job.id);
    if (!['queued', 'running'].includes(live.status)) {
      o.terminal = live.status;
      if (live.status !== 'succeeded') throw Error('Offline job ' + live.status);
      return live;
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('Offline job did not finish');
};
