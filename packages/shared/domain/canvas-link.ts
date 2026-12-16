// Stable local identity only: no file paths, credentials, commands or media URLs.
import brand from '../brand.json';
export let canvasLinkScheme = brand.protocolScheme;
const testLinkScheme = new RegExp(`^${brand.protocolScheme}-[a-z0-9]{1,40}$`);
export function setCanvasLinkScheme(scheme: string) {
  if (scheme !== brand.protocolScheme && !testLinkScheme.test(scheme)) throw new Error('Invalid canvas link scheme');
  canvasLinkScheme = scheme;
}
export function isCanvasLinkProtocol(protocol: string) {
  return protocol === `${canvasLinkScheme}:` || protocol === `${brand.protocolScheme}:`;
}
export function hasCanvasLinkScheme(value: string) {
  const protocol = value.slice(0, value.indexOf(':') + 1).toLowerCase();
  return isCanvasLinkProtocol(protocol);
}
const identity = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/;
export function parseSkillLink(value: unknown): { skillId: string } | undefined {
  if (typeof value !== 'string' || value.length > 1024) return;
  try {
    const url = new URL(value);
    if (
      !isCanvasLinkProtocol(url.protocol) ||
      url.hostname !== 'skills' ||
      url.username ||
      url.password ||
      url.port ||
      value.includes('?') ||
      value.includes('#')
    )
      return;
    const skillId = url.pathname.slice(1);
    const rawPath = /^[^:]+:\/\/[^/]+(\/[^?#]*)$/.exec(value)?.[1];
    if (rawPath !== url.pathname || !identity.test(skillId)) return;
    return { skillId };
  } catch {
    return;
  }
}
export function parseCanvasLink(value: unknown): { projectId: string; nodeId: string } | undefined {
  if (typeof value !== 'string' || value.length > 1024) return;
  try {
    const url = new URL(value);
    if (
      !isCanvasLinkProtocol(url.protocol) ||
      url.hostname !== 'canvas' ||
      url.pathname !== '/locate' ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      [...url.searchParams.keys()].some(key => key !== 'projectId' && key !== 'nodeId') ||
      url.searchParams.getAll('projectId').length !== 1 ||
      url.searchParams.getAll('nodeId').length !== 1
    )
      return;
    const projectId = url.searchParams.get('projectId')!,
      nodeId = url.searchParams.get('nodeId')!;
    if (!identity.test(projectId) || !identity.test(nodeId)) return;
    return { projectId, nodeId };
  } catch {
    return;
  }
}
export function canvasNodeLink(projectId: string, nodeId: string): string {
  if (!identity.test(projectId) || !identity.test(nodeId)) throw new Error('无效的画布元素标识');
  return `${canvasLinkScheme}://canvas/locate?projectId=${encodeURIComponent(projectId)}&nodeId=${encodeURIComponent(nodeId)}`;
}
