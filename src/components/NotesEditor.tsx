import { useEffect, useRef, useState, type RefObject } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extensions';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  Bold,
  Code,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Strikethrough,
  Underline as UnderlineIcon,
  type LucideIcon,
} from 'lucide-react';
import { HASHTAG } from '../lib/tags';
import { MicButton } from './Mic';
import { isEmptyHtml, toEditorHtml } from '../lib/richtext';

/** Highlights #hashtags while typing. They become tags when the notes are saved. */
const HashtagHighlight = Extension.create({
  name: 'hashtagHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('hashtagHighlight'),
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isText || !node.text || node.marks.some((m) => m.type.name === 'code')) return;
              for (const m of node.text.matchAll(HASHTAG)) {
                const from = pos + m.index! + m[1].length;
                decos.push(Decoration.inline(from, from + 1 + m[2].length, { class: 'hashtag' }));
              }
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

interface Props {
  value: string | null | undefined;
  onSave: (html: string) => void;
  onError: (m: string) => void;
  placeholder?: string;
  /** Set to a function that puts the cursor at the end of the notes, once the editor is ready. */
  focusRef?: RefObject<(() => void) | null>;
}

export default function NotesEditor({ value, onSave, onError, placeholder = 'Add notes… use #tags, **bold**, - lists', focusRef }: Props) {
  // The last saved HTML, kept in refs so the blur handler never sees stale props.
  const [initial] = useState(() => toEditorHtml(value));
  const saved = useRef(initial);
  const save = useRef(onSave);
  useEffect(() => {
    save.current = onSave;
  }, [onSave]);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
      }),
      Placeholder.configure({ placeholder }),
      HashtagHighlight,
    ],
    content: initial,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: { class: 'notes-content', 'aria-label': 'Notes' } },
    onBlur: ({ editor }) => {
      const html = editor.isEmpty || isEmptyHtml(editor.getHTML()) ? '' : editor.getHTML();
      if (html === saved.current) return;
      saved.current = html;
      save.current(html);
    },
  });

  useEffect(() => {
    if (!focusRef || !editor) return;
    focusRef.current = () => void editor.commands.focus('end');
    return () => {
      focusRef.current = null;
    };
  }, [editor, focusRef]);

  return (
    <div className="notes">
      {editor && <Toolbar editor={editor} onError={onError} />}
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor, onError }: { editor: Editor; onError: (m: string) => void }) {
  // Dictation is inserted at the cursor; interim words are replaced as recognition refines them.
  const dictation = useRef({ from: 0, length: 0 });
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      h2: e.isActive('heading', { level: 2 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      code: e.isActive('code'),
      link: e.isActive('link'),
    }),
  });

  const btn = (Icon: LucideIcon, label: string, active: boolean, run: () => void) => (
    <button
      type="button"
      className={active ? 'on' : ''}
      title={label}
      aria-label={label}
      aria-pressed={active}
      // Keep focus (and the selection) in the editor.
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      <Icon size={15} strokeWidth={2.2} />
    </button>
  );

  const chain = () => editor.chain().focus();

  return (
    <div className="notes-toolbar" role="toolbar" aria-label="Formatting">
      {btn(Bold, 'Bold (Ctrl+B)', s.bold, () => chain().toggleBold().run())}
      {btn(Italic, 'Italic (Ctrl+I)', s.italic, () => chain().toggleItalic().run())}
      {btn(UnderlineIcon, 'Underline (Ctrl+U)', s.underline, () => chain().toggleUnderline().run())}
      {btn(Strikethrough, 'Strikethrough', s.strike, () => chain().toggleStrike().run())}
      <span className="sep" />
      {btn(Heading2, 'Heading', s.h2, () => chain().toggleHeading({ level: 2 }).run())}
      {btn(List, 'Bulleted list', s.bullet, () => chain().toggleBulletList().run())}
      {btn(ListOrdered, 'Numbered list', s.ordered, () => chain().toggleOrderedList().run())}
      {btn(Quote, 'Quote', s.quote, () => chain().toggleBlockquote().run())}
      {btn(Code, 'Code', s.code, () => chain().toggleCode().run())}
      {btn(Link2, 'Link', s.link, () => {
        if (s.link) return void chain().unsetLink().run();
        const url = window.prompt('Link URL');
        if (url?.trim()) chain().extendMarkRange('link').setLink({ href: url.trim() }).run();
      })}
      <span className="grow" />
      <MicButton
        className="notes-mic"
        size={15}
        onError={onError}
        onStart={() => {
          const { from } = editor.state.selection;
          const before = editor.state.doc.textBetween(Math.max(0, from - 1), from);
          if (before && !/\s/.test(before)) editor.chain().focus().insertContentAt(from, ' ').run();
          dictation.current = { from: editor.state.selection.from, length: 0 };
        }}
        onText={(t) => {
          const d = dictation.current;
          editor
            .chain()
            .focus()
            .insertContentAt({ from: d.from, to: d.from + d.length }, t ? { type: 'text', text: t } : [])
            .run();
          d.length = t.length;
        }}
      />
    </div>
  );
}
