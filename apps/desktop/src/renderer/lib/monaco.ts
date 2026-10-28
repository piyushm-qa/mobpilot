// Offline Monaco: bundle the editor + workers instead of loading from a CDN.
import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';

self.MonacoEnvironment = {
  getWorker: (_id: string, label: string) => (label === 'typescript' || label === 'javascript' ? new TsWorker() : new EditorWorker()),
};

// Generated specs rely on runner globals ($, driver, expect) and packages that
// are not resolvable inside the editor — keep syntax checks, skip type errors.
const ts = monaco.languages.typescript;
ts.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
ts.typescriptDefaults.setCompilerOptions({ target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, allowNonTsExtensions: true, strict: true });

monaco.editor.defineTheme('mobpilot-dark', {
  base: 'vs-dark', inherit: true, rules: [],
  colors: { 'editor.background': '#0b0c10', 'editorGutter.background': '#0b0c10', 'editor.lineHighlightBackground': '#161920', 'editorLineNumber.foreground': '#3d4352' },
});
monaco.editor.defineTheme('mobpilot-light', { base: 'vs', inherit: true, rules: [], colors: { 'editor.background': '#ffffff' } });

loader.config({ monaco });
export { monaco };
