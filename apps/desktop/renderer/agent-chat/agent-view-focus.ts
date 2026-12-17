export type AgentViewFocus = {
  openEdit?: string;
  agentOpened: boolean;
  dismissed: boolean;
  editingNodeId?: string;
};

export const initialAgentViewFocus: AgentViewFocus = { agentOpened: false, dismissed: false };

type FocusEvent =
  | { type: 'projectChanged' }
  | { type: 'touch'; surface: 'canvas' | 'editor'; nodeId: string }
  | { type: 'open'; nodeId: string }
  | { type: 'reveal'; nodeId: string }
  | { type: 'close' }
  | { type: 'idle' };

export function agentViewFocus(state: AgentViewFocus, event: FocusEvent): AgentViewFocus {
  switch (event.type) {
    case 'projectChanged':
      return initialAgentViewFocus;
    case 'reveal':
      if (state.dismissed || state.openEdit === event.nodeId) return state;
      return { ...state, openEdit: event.nodeId, agentOpened: false };
    case 'open':
      return { ...state, openEdit: event.nodeId, agentOpened: false };
    case 'close':
      return {
        ...state,
        openEdit: undefined,
        agentOpened: false,
        dismissed: state.dismissed || (state.agentOpened && state.editingNodeId !== undefined),
      };
    case 'idle':
      return { ...state, dismissed: false, editingNodeId: undefined };
    case 'touch':
      if (event.surface === 'canvas')
        return {
          openEdit: state.agentOpened ? undefined : state.openEdit,
          agentOpened: false,
          dismissed: state.dismissed,
          editingNodeId: undefined,
        };
      return {
        ...state,
        editingNodeId: event.nodeId,
        ...(!state.dismissed
          ? {
              openEdit: event.nodeId,
              agentOpened: state.openEdit === event.nodeId ? state.agentOpened : true,
            }
          : {}),
      };
  }
}
