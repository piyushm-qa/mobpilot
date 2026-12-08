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

// Both themes follow the design system tokens in index.css (surface, text-3, violet cursor and selection).
monaco.editor.defineTheme('mobpilot-dark', {
  base: 'vs-dark', inherit: true, rules: [],
  colors: {
    'editor.background': '#17132b', 'editorGutter.background': '#17132b', 'editor.lineHighlightBackground': '#201b38', 'editor.lineHighlightBorder': '#00000000',
    'editorLineNumber.foreground': '#5d5972', 'editorLineNumber.activeForeground': '#b3aecb', 'editorCursor.foreground': '#c4a6ff',
    'editor.selectionBackground': '#8b3dff40', 'editor.inactiveSelectionBackground': '#8b3dff26',
  },
});
monaco.editor.defineTheme('mobpilot-light', {
  base: 'vs', inherit: true, rules: [],
  colors: {
    'editor.background': '#ffffff', 'editorGutter.background': '#ffffff', 'editor.lineHighlightBackground': '#f7f6fb', 'editor.lineHighlightBorder': '#00000000',
    'editorLineNumber.foreground': '#a29eb5', 'editorLineNumber.activeForeground': '#5d5972', 'editorCursor.foreground': '#6a00f4',
    'editor.selectionBackground': '#6a00f42e', 'editor.inactiveSelectionBackground': '#6a00f41a',
  },
});

loader.config({ monaco });
export { monaco };
