// A legacy desktop opens a project when the window ID is absent. Always
// negotiate on the same transport that will receive the request.
export async function callDesktopTool(client, params, options) {
  const send = request => client.callTool(request, undefined, options);
  if (params.name !== 'target_project') return send(params);
  const inventory = await send({ name: 'list_projects', arguments: {} });
  if (inventory.isError) return inventory;
  const { windows, capabilities } =
    inventory.structuredContent ?? JSON.parse(inventory.content.find(c => c.type === 'text').text);
  if (capabilities?.targetProjectNavigation === true) return send(params);
  const { navigation = 'none', ...args } = params.arguments ?? {};
  const matches = windows?.filter(
    w =>
      w.projectId === args.projectId &&
      Number.isInteger(w.windowId) &&
      w.windowId > 0 &&
      (args.windowId === undefined || w.windowId === args.windowId),
  );
  if (navigation !== 'none' || 'bindingId' in args || matches?.length !== 1) {
    const error = {
      code: 'PROJECT_NOT_OPEN',
      committed: false,
      message: 'This desktop requires an exact open window and project. Open the project manually or update OpenKino.',
    };
    return { isError: true, structuredContent: error, content: [{ type: 'text', text: JSON.stringify(error) }] };
  }
  return send({ ...params, arguments: { ...args, windowId: matches[0].windowId } });
}
