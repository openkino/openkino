import { describe, expect, it } from 'vitest';
import { canvasViewSchema } from '../packages/shared/domain/canvas-view';
import { canvasToolDescriptions } from '../apps/desktop/main/agent/canvas-agent-tools';
import { canvasRailMessages as enRail } from '../packages/shared/i18n/locales/canvas-rail.en';
import { canvasRailMessages as zhRail } from '../packages/shared/i18n/locales/canvas-rail.zh';

describe('unified Assets panel and Starred rail contract', () => {
  it("accepts panel='assets' and rejects removed 'library' and 'history' panel values", () => {
    expect(canvasViewSchema.parse({ action: 'open_panel', panel: 'assets' })).toEqual({
      action: 'open_panel',
      panel: 'assets',
    });
    expect(canvasViewSchema.parse({ action: 'open_panel', panel: null })).toEqual({
      action: 'open_panel',
      panel: null,
    });
    expect(() => canvasViewSchema.parse({ action: 'open_panel', panel: 'library' })).toThrow();
    expect(() => canvasViewSchema.parse({ action: 'open_panel', panel: 'history' })).toThrow();
    expect(canvasToolDescriptions.canvas_view).toContain(
      'panel=search|assets|templates|elements|trash|favorites|edits',
    );
  });

  it('exposes Assets, Subjects, and Starred rail labels in both zh and en locales', () => {
    expect(zhRail['canvasRail.assets']).toEqual(['资产']);
    expect(zhRail['canvasRail.subjects']).toEqual(['主体']);
    expect(zhRail['canvasRail.favorites']).toEqual(['标星']);
    expect(enRail['canvasRail.assets']).toEqual(['Assets']);
    expect(enRail['canvasRail.subjects']).toEqual(['Subjects']);
    expect(enRail['canvasRail.favorites']).toEqual(['Starred']);
  });
});
