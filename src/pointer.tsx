import type { MouseEvent } from "@opentui/core";
import { type BoxProps, type TextProps, useRenderer } from "@opentui/react";
import {
  createContext,
  type Dispatch,
  type SetStateAction,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { theme as c } from "./theme.ts";

export const PointerDisabled = createContext(false);

type Action = {
  onPress?: (event: MouseEvent) => void;
  hoverColor?: string;
};

// Press and release must belong to the same control. Never activate on drag,
// right-click, or a release over a dialog that appeared after mouse-down.
function usePress(onPress: Action["onPress"]) {
  const renderer = useRenderer();
  const disabled = useContext(PointerDisabled) || !onPress;
  const [over, setOver] = useState(false);
  const pressed = useRef(false);
  const hovered = over && !disabled;
  useEffect(() => {
    if (!hovered) return;
    renderer.setMousePointer("pointer");
    return () => renderer.setMousePointer("default");
  }, [hovered, renderer]);
  return {
    hovered,
    events: {
      onMouseOver: () => setOver(true),
      onMouseOut: () => {
        setOver(false);
        pressed.current = false;
      },
      onMouseDrag: () => {
        pressed.current = false;
      },
      onMouseDown: (event: MouseEvent) => {
        pressed.current = !disabled && event.button === 0;
        if (pressed.current) event.stopPropagation();
      },
      onMouseUp: (event: MouseEvent) => {
        const activate = pressed.current && !disabled && event.button === 0;
        pressed.current = false;
        if (activate) {
          event.stopPropagation();
          onPress?.(event);
        }
      },
    },
  };
}

export function Clickable({ onPress, hoverColor, backgroundColor, ...props }: BoxProps & Action) {
  const { hovered, events } = usePress(onPress);
  return (
    <box
      {...props}
      {...events}
      backgroundColor={
        hovered ? (hoverColor ?? (backgroundColor ? c.border : c.hover)) : backgroundColor
      }
    />
  );
}

export function Button({ onPress, hoverColor = c.border, bg, ...props }: TextProps & Action) {
  const { hovered, events } = usePress(onPress);
  return <text selectable={false} {...props} {...events} bg={hovered ? hoverColor : bg} />;
}

export function wheel(move: (step: number) => void) {
  return {
    onMouseScroll(event: MouseEvent) {
      const scroll = event.scroll;
      if (!scroll || (scroll.direction !== "down" && scroll.direction !== "up")) return;
      event.stopPropagation();
      move((scroll.direction === "down" ? 1 : -1) * Math.max(1, scroll.delta));
    },
  };
}

export type SelectIndex = Dispatch<SetStateAction<number>>;

// A click changes selection without re-centering the list under the pointer.
// Keyboard navigation reveals off-screen rows. The wheel moves the viewport too.
export function useListWindow(
  length: number,
  count: number,
  selection?: number,
  select?: SelectIndex,
  follow = 0,
) {
  const disabled = useContext(PointerDisabled);
  const limit = Math.max(0, length - count);
  const [offset, setOffset] = useState(follow);
  const [anchor, setAnchor] = useState(follow);
  const first =
    selection === undefined
      ? Math.min(limit, anchor === follow ? offset : follow)
      : Math.max(0, selection - count + 1, Math.min(offset, selection, limit));
  if (follow !== anchor) setAnchor(follow);
  if (first !== offset) setOffset(first);
  const scroll = wheel((step) => {
    if (disabled || !length) return;
    // A terminal can deliver several wheel ticks in one React batch.
    setOffset((value) => Math.max(0, Math.min(limit, value + step)));
    select?.((value) => Math.max(0, Math.min(length - 1, value + step)));
  });
  return { first, scroll };
}
