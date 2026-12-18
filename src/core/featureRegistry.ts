import * as vscode from 'vscode';

export interface FeatureModule {
  readonly id: string;
  readonly settingKey: string;
  activate(): vscode.Disposable;
}

/**
 * Ensures disabled modules consume zero memory, zero watchers, and zero background Git calls.
 */
export class FeatureRegistry implements vscode.Disposable {
  private active = new Map<string, vscode.Disposable>();
  private modules: FeatureModule[] = [];
  private configWatcher: vscode.Disposable;

  constructor() {
    this.configWatcher = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('deepgit.features')) {
        this.reconcile();
      }
    });
  }

  register(mod: FeatureModule): void {
    this.modules.push(mod);
    this.syncModule(mod);
  }

  private isEnabled(settingKey: string): boolean {
    return vscode.workspace.getConfiguration('deepgit.features').get<boolean>(settingKey, true);
  }

  private syncModule(mod: FeatureModule): void {
    const enabled = this.isEnabled(mod.settingKey);
    const existing = this.active.get(mod.id);

    if (enabled && !existing) {
      this.active.set(mod.id, mod.activate());
    } else if (!enabled && existing) {
      existing.dispose();
      this.active.delete(mod.id);
    }
  }

  reconcile(): void {
    for (const mod of this.modules) {
      this.syncModule(mod);
    }
  }

  dispose(): void {
    this.configWatcher.dispose();
    for (const disp of this.active.values()) {
      disp.dispose();
    }
    this.active.clear();
  }
}
