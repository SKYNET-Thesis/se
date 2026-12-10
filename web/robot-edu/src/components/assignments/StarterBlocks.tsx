import * as Blockly from 'blockly';
import { BlocklyCanvas } from '../studio/BlocklyCanvas';
import { practicalToolbox } from '../studio/blocklyConfig';

/** The Blockly Lab's own toolbox as an authoring canvas. A separate module so Blockly is only downloaded when an instructor opens a Blockly practical. */
export default function StarterBlocks({ initialState, readOnly, onSave }: { initialState: Record<string, unknown>; readOnly: boolean; onSave: (state: Record<string, unknown>) => void }) {
  let workspace: Blockly.WorkspaceSvg | null = null;
  return (
    <BlocklyCanvas initialState={initialState} toolbox={practicalToolbox as Blockly.utils.toolbox.ToolboxDefinition} readOnly={readOnly}
      onReady={(ws) => { workspace = ws; }}
      onChange={(event) => { if (!event.isUiEvent && workspace) onSave(Blockly.serialization.workspaces.save(workspace) as Record<string, unknown>); }} />
  );
}
