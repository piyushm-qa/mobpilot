import Editor from '@monaco-editor/react';
import '../lib/monaco';

function language(path: string): string {
  if (/\.tsx?$/.test(path)) return 'typescript';
  if (/\.m?jsx?$/.test(path)) return 'javascript';
  if (path.endsWith('.json')) return 'json';
  if (/\.ya?ml$/.test(path)) return 'yaml';
  if (path.endsWith('.md')) return 'markdown';
  return 'plaintext';
}

export function CodeEditor({ path, value, onChange, readOnly }: { path: string; value: string; onChange?: (v: string) => void; readOnly?: boolean }) {
  const dark = document.documentElement.dataset['theme'] !== 'light';
  return (
    <Editor
      path={path}
      value={value}
      language={language(path)}
      theme={dark ? 'mobpilot-dark' : 'mobpilot-light'}
      onChange={(v) => onChange?.(v ?? '')}
      options={{
        readOnly,
        fontFamily: '"JetBrains Mono Variable", monospace',
        fontSize: 12.5,
        lineHeight: 20,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        padding: { top: 12 },
        tabSize: 2,
        renderLineHighlight: 'line',
        smoothScrolling: true,
        automaticLayout: true,
      }}
    />
  );
}
