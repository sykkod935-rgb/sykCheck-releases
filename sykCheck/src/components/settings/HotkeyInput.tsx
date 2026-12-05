import type React from "react";

const CODE_TO_KEY: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Enter",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
};

export function formatKeyEvent(e: React.KeyboardEvent): string | null {
  if (e.code === "Backspace" || e.code === "Delete") return "";
  if (
    e.key === "Control" ||
    e.key === "Shift" ||
    e.key === "Alt" ||
    e.key === "Meta" ||
    e.code.startsWith("Control") ||
    e.code.startsWith("Shift") ||
    e.code.startsWith("Alt") ||
    e.code.startsWith("Meta")
  ) {
    return null;
  }

  // Use physical e.code so Thai keyboard layout & Shift+Digit work reliably!
  let keyName: string | null = null;
  if (/^Key[A-Z]$/.test(e.code)) {
    keyName = e.code.slice(3);
  } else if (/^Digit[0-9]$/.test(e.code)) {
    keyName = e.code.slice(5);
  } else if (/^F\d{1,2}$/.test(e.code)) {
    keyName = e.code;
  } else if (/^Numpad[0-9]$/.test(e.code)) {
    keyName = e.code;
  } else if (CODE_TO_KEY[e.code]) {
    keyName = CODE_TO_KEY[e.code];
  } else if (e.key === " ") {
    keyName = "Space";
  } else if (/^[A-Za-z0-9]$/.test(e.key)) {
    keyName = e.key.toUpperCase();
  }

  if (!keyName) return null;

  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(keyName);
  return parts.join("+");
}

interface HotkeyInputProps {
  fieldId: string;
  value: string;
  recordingFieldId: string | null;
  onSetRecordingField: (id: string | null) => void;
  onChange: (next: string) => void;
}

export function HotkeyInput({
  fieldId,
  value,
  recordingFieldId,
  onSetRecordingField,
  onChange,
}: HotkeyInputProps) {
  const recording = recordingFieldId === fieldId;

  return (
    <button
      type="button"
      className={`hotkey-recorder ${recording ? "recording" : ""} ${!value ? "not-set" : ""}`}
      onClick={() => onSetRecordingField(fieldId)}
      onBlur={() => {
        if (recordingFieldId === fieldId) onSetRecordingField(null);
      }}
      onKeyDown={(e) => {
        if (!recording) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          onSetRecordingField(null);
          return;
        }
        const formatted = formatKeyEvent(e);
        if (formatted !== null) {
          onChange(formatted);
          onSetRecordingField(null);
        }
      }}
    >
      {recording ? "Press keys..." : value || "Not Set"}
    </button>
  );
}
