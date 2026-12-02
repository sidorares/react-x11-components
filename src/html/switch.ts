// A checkbox with a `switch` attribute (HTML 4.10.5.1.15): a track with a
// thumb, at the inline start of the control's own writing mode and direction
// where it is off and at the end where it is on.
//
// Core's `<Switch>` is the look, and it will not do as it is: its track runs
// across alone, its thumb goes by `start` and so only by `direction`, and a
// disabled one is the same grey whether it is on or off, so a switch that is
// disabled and on drew what one off did the other way round. Each of the
// states is a look of its own in every engine that has a switch, which WPT's
// `input-checkbox-switch-states-*` holds it to, so it is drawn here, from
// the same tokens.
//
// It is a box with an `onClick`, which core makes a click of Space and Enter
// too (`Node.defaultKeyDown`), as it does for its own widgets.
import React from 'react';
import type { ReactElement } from 'react';
import { useTheme } from 'react-x11';
import type { MouseEvent as X11MouseEvent, DrawnNode } from 'react-x11';
import type { Style } from 'react-x11/style';

import type { GaugeFlow } from './controls.js';
import { attr } from './dom.js';
import type { Element } from './dom.js';
import { hx } from './hx.js';

export interface SwitchProps {
  /** The checkbox, whose `checked` it shows. */
  element: Element;
  disabled: boolean;
  /** The way its thumb goes as it is checked (`ControlRect.switchFlow`). */
  flow: GaugeFlow;
  /** Its box, which the track fills. */
  size: { width: number; height: number };
  tabIndex?: -1;
  'aria-label'?: string;
  cursor?: string;
  /** It was pressed, or Space or Enter pressed it: what a click on the
   *  checkbox does, which may be cancelled. */
  onClick: (ev: Partial<X11MouseEvent<DrawnNode>>) => void;
}

/** How much of its track's thickness is left either side of the thumb. */
const INSET = 0.1;

/** How a disabled switch is faded, track and thumb alike, so that one on
 *  and one off are still told apart by their colours. */
const DISABLED_OPACITY = 0.45;

export function SwitchWidget(props: SwitchProps): ReactElement {
  const { element, disabled, flow, size } = props;
  const theme = useTheme();
  // what the checkbox holds now, read again after the press that may have
  // changed it, which changes no rect and so renders nothing else
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  const checked = attr(element, 'checked') !== undefined;
  const down = flow === 'column' || flow === 'column-reverse';
  const length = down ? size.height : size.width;
  const thickness = down ? size.width : size.height;
  const inset = Math.max(1, Math.round(thickness * INSET));
  const thumb = Math.max(0, thickness - 2 * inset);
  // where along the track the thumb starts, from the track's left or top
  const fromStart = checked ? length - inset - thumb : inset;
  const reversed = flow === 'row-reverse' || flow === 'column-reverse';
  const along = reversed ? length - fromStart - thumb : fromStart;
  const track: Style = {
    width: '100%',
    height: '100%',
    borderRadius: thickness / 2,
    backgroundColor: checked ? theme.accent : theme.border,
    ...(disabled && { opacity: DISABLED_OPACITY }),
    ...(props.cursor && { cursor: props.cursor }),
    ...(!disabled && {
      ':hover': {
        backgroundColor: checked ? theme.accentHover : theme.textMuted,
      },
      ':active': {
        backgroundColor: checked ? theme.accentActive : theme.textMutedActive,
      },
    }),
  };
  return hx(
    'box',
    {
      role: 'switch',
      'aria-checked': checked,
      ...(props['aria-label'] && { 'aria-label': props['aria-label'] }),
      ...(disabled
        ? { disabled: true }
        : {
            focusable: true,
            ...(props.tabIndex !== undefined && { tabIndex: props.tabIndex }),
            onClick: (ev: Partial<X11MouseEvent<DrawnNode>>) => {
              props.onClick(ev);
              redraw();
            },
          }),
      style: track,
    },
    hx('box', {
      style: {
        position: 'absolute',
        width: thumb,
        height: thumb,
        borderRadius: thumb / 2,
        backgroundColor: theme.surface,
        ...(down ? { top: along, left: inset } : { left: along, top: inset }),
      },
    }),
  );
}
