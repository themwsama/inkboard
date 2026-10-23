import type * as React from 'react';
type El = React.ReactElement;
export type InkName = 'black' | 'red' | 'blue' | 'green' | 'orange';
export type HighlightName = 'hl-yellow' | 'hl-green' | 'hl-blue' | 'hl-pink';
export type ShapeKind = 'circle' | 'rect' | 'diamond' | 'triangle';
export type ToolName = 'select' | 'pen' | 'eraser' | 'text' | 'shape' | 'arrow';
export type IconName = 'select' | 'pen' | 'eraser' | 'text' | 'circle' | 'rect' | 'diamond' | 'triangle' | 'arrow' | 'undo' | 'redo' | 'video' | 'robot' | 'sliders' | 'plus' | 'minus' | 'sheet' | 'search' | 'close' | 'send' | 'stop' | 'file' | 'image' | 'check' | 'chevron' | 'sidebar' | 'list' | 'marker' | 'sparkle' | 'trash' | 'copy' | 'locate' | 'broken' | 'hand';
export type BoardPreset = 'bg-1' | 'bg-2' | 'bg-3' | 'bg-4' | 'bg-5';
export type BoardPattern = 'dots' | 'grid' | 'plain';

export interface IconProps extends React.SVGAttributes<SVGElement> { name: IconName; size?: number }
export declare function Icon(p: IconProps): El;
export interface LogoProps { size?: number; wordmark?: boolean }
export declare function Logo(p: LogoProps): El;
export interface ScribbleProps { width?: number }
export declare function Scribble(p: ScribbleProps): El;
export interface KbdProps { children: React.ReactNode }
export declare function Kbd(p: KbdProps): El;
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'quiet' | 'primary' | 'ghost' | 'danger'; size?: 'md' | 'sm'; icon?: IconName }
export declare function Button(p: ButtonProps): El;
export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { icon: IconName; label: string; active?: boolean; size?: number }
export declare function IconButton(p: IconButtonProps): El;
export interface TooltipProps { label: string; keyHint?: string; side?: 'bottom' | 'left'; open?: boolean; children: React.ReactNode }
export declare function Tooltip(p: TooltipProps): El;
export interface ToggleProps { label: string; hint?: string; checked?: boolean; disabled?: boolean; onChange?: (on: boolean) => void }
export declare function Toggle(p: ToggleProps): El;
export interface CheckboxProps { label: string; checked?: boolean; onChange?: (on: boolean) => void }
export declare function Checkbox(p: CheckboxProps): El;

export interface ToolButtonProps { icon: IconName; label: string; keyHint?: string; active?: boolean; disabled?: boolean; showKey?: boolean; onClick?: (e: React.MouseEvent) => void }
export declare function ToolButton(p: ToolButtonProps): El;
export interface ShapePickerProps { value?: ShapeKind; open?: boolean; onChange?: (k: ShapeKind) => void }
export declare function ShapePicker(p: ShapePickerProps): El;
export interface ColorSwatchesProps { value?: InkName | HighlightName; onChange?: (name: string) => void; colors?: [string, string][]; showKeys?: boolean; label?: string }
export declare function ColorSwatches(p: ColorSwatchesProps): El;
export interface ToolbarProps { tool?: ToolName; shape?: ShapeKind; color?: InkName; canUndo?: boolean; canRedo?: boolean; videoImport?: boolean; pickerOpen?: boolean; onToolChange?: (t: ToolName) => void }
export declare function Toolbar(p: ToolbarProps): El;
export interface ZoomControlProps { zoom?: number }
export declare function ZoomControl(p: ZoomControlProps): El;
export interface ChatReopenButtonProps { onClick?: () => void }
export declare function ChatReopenButton(p: ChatReopenButtonProps): El;

export interface SaveIndicatorProps { state?: 'saving' | 'saved' }
export declare function SaveIndicator(p: SaveIndicatorProps): El;
export interface TitleBarProps { inkboard?: string; tab?: string; save?: 'saving' | 'saved' }
export declare function TitleBar(p: TitleBarProps): El;
export interface TabItemProps { name: string; index?: number; active?: boolean; editing?: boolean; onClick?: () => void; onRename?: (name: string) => void }
export declare function TabItem(p: TabItemProps): El;
export interface TabListProps { tabs?: string[]; active?: number; editing?: number }
export declare function TabList(p: TabListProps): El;
export interface InkboardSwitcherProps { name?: string; open?: boolean; inkboards?: string[]; root?: string }
export declare function InkboardSwitcher(p: InkboardSwitcherProps): El;
export interface SidebarProps { inkboard?: string; tabs?: string[]; active?: number; switcherOpen?: boolean }
export declare function Sidebar(p: SidebarProps): El;

export interface BoardBackgroundProps { preset?: BoardPreset; pattern?: BoardPattern; className?: string; style?: React.CSSProperties; children?: React.ReactNode }
export declare function BoardBackground(p: BoardBackgroundProps): El;
export interface SheetProps { font?: 'sans' | 'serif' | 'hand'; page?: number; caption?: string; scale?: number; selected?: boolean; marginLine?: boolean; children?: React.ReactNode }
export declare function Sheet(p: SheetProps): El;
export interface FormatBarProps { font?: 'sans' | 'serif' | 'hand'; size?: number; marks?: ('bold' | 'italic' | 'underline' | 'strike')[]; highlight?: HighlightName }
export declare function FormatBar(p: FormatBarProps): El;
export type MenuRow = [label: string, shortcut?: string, icon?: IconName, tone?: 'danger'] | '-';
export interface ContextMenuProps { items?: MenuRow[]; x?: number; y?: number }
export declare function ContextMenu(p: ContextMenuProps): El;
export interface FileCardProps { name: string; kind?: 'PDF' | 'DOCX' | 'FILE'; bytes?: number; tooLarge?: boolean; width?: number; height?: number; selected?: boolean }
export declare function FileCard(p: FileCardProps): El;
export interface DocumentViewProps { name?: string; kind?: 'PDF' | 'DOCX'; pages?: number; page?: number; mode?: 'paged' | 'scroll'; width?: number; height?: number; ratio?: number; selected?: boolean }
export declare function DocumentView(p: DocumentViewProps): El;
export interface MissingFileProps { name: string; reason?: 'moved' | 'drive'; lastLocation?: string; width?: number; height?: number }
export declare function MissingFile(p: MissingFileProps): El;
export interface DropZoneProps { active?: boolean }
export declare function DropZone(p: DropZoneProps): El;
export interface ToastProps { children?: React.ReactNode; icon?: IconName; action?: string }
export declare function Toast(p: ToastProps): El;

export interface AgentPickerProps { value?: 'claude' | 'codex'; onChange?: (a: 'claude' | 'codex') => void }
export declare function AgentPicker(p: AgentPickerProps): El;
export interface BubbleProps { from?: 'user' | 'agent'; agent?: string; inkboard?: string; activity?: string[]; children?: React.ReactNode }
export declare function Bubble(p: BubbleProps): El;
export interface SystemLineProps { children: React.ReactNode }
export declare function SystemLine(p: SystemLineProps): El;
export interface TypingIndicatorProps { agent?: string }
export declare function TypingIndicator(p: TypingIndicatorProps): El;
export interface SuggestionsProps { items?: string[] }
export declare function Suggestions(p: SuggestionsProps): El;
export interface ContextChipsProps { tab?: string; selection?: string | null }
export declare function ContextChips(p: ContextChipsProps): El;
export interface ComposerProps { streaming?: boolean; placeholder?: string }
export declare function Composer(p: ComposerProps): El;
export interface ChatPanelProps { agent?: 'claude' | 'codex'; inkboard?: string; tab?: string; streaming?: boolean; empty?: boolean }
export declare function ChatPanel(p: ChatPanelProps): El;

export interface DialogProps { title?: string; children?: React.ReactNode; footer?: React.ReactNode; width?: number; open?: boolean }
export declare function Dialog(p: DialogProps): El;
export interface Step { label: string; state: 'pending' | 'active' | 'done' | 'failed'; reason?: string }
export interface StepListProps { steps: Step[] }
export declare function StepList(p: StepListProps): El;
export interface ImportDialogProps { url?: string; running?: boolean; failed?: boolean; agent?: string; chat?: boolean }
export declare function ImportDialog(p: ImportDialogProps): El;
export interface BoardPresetPickerProps { value?: BoardPreset; pattern?: BoardPattern }
export declare function BoardPresetPicker(p: BoardPresetPickerProps): El;
export interface KeyRecorderProps { rows?: [string, string][]; recording?: number }
export declare function KeyRecorder(p: KeyRecorderProps): El;
export interface SettingsModalProps { section?: 'general' | 'board' | 'keyboard' }
export declare function SettingsModal(p: SettingsModalProps): El;
export interface AppWindowProps { chatOpen?: boolean; sidebarOpen?: boolean; tool?: ToolName; preset?: BoardPreset; pattern?: BoardPattern }
export declare function AppWindow(p: AppWindowProps): El;
