// What a selector asks of a form control, one answer for a stylesheet and a
// page's `matches()`: each compiles these (`Cascade`, `DomHost._selectOptions`)
// and a page that styles a field by `:invalid` and reads `matches(':invalid')`
// cannot hear two things. The pure half is `form.ts`.
import { Element, Text } from 'domhandler';

import { SVG_NS, hasCustomState, namespaceOf, tagOf } from './dom.js';
import { directionOf } from './direction.js';
import {
  isActuallyDisabled,
  isDefault,
  isEnabled,
  isInRange,
  isIndeterminate,
  isInvalid,
  isOutOfRange,
  optionChecked,
  isReadOnly,
  isReadWrite,
  isUserInvalid,
  isUserValid,
  isValid,
  placeholderShown,
} from './form.js';

/** Whether an `<a>` or an `<area>` has an `href`: a drawing's `<a>` by
 *  XLink's as well as by its own (SVG 2, 16.4). */
const hasHref = (el: Element): boolean =>
  el.attribs.href !== undefined ||
  (el.attribs['xlink:href'] !== undefined &&
    tagOf(el) === 'a' &&
    namespaceOf(el) === SVG_NS);

/** What reads what an element holds. `:empty` has no child but a comment,
 *  as every engine has it: css-select takes an element of white space for an
 *  empty one, the Selectors 4 draft's reading, which none ships, and Acid3's
 *  test 38 asks the difference. */
export const TREE_PSEUDOS = {
  empty: (el: Element): boolean =>
    el.children.every(
      (kid) => !(kid instanceof Element) && !(kid instanceof Text && kid.data),
    ),
};

/**
 * css-select's `aliases` come before a function of the same name, so a
 * pseudo-class it has an alias for is taken over by a string naming a
 * function of ours: its `:read-only` and `:read-write` are text fields'
 * alone, and need a `type` written out, and its `:disabled` and `:enabled`
 * read a control's own attribute, and no fieldset around it.
 *
 * `:blank` and `:local-link` are not here, and a rule that names one is
 * dropped: Chromium, Firefox and WebKit all refuse them, so a page that
 * writes either has written it for no browser.
 */
export const CONTROL_PSEUDOS = {
  valid: (el: Element) => isValid(el),
  invalid: (el: Element) => isInvalid(el),
  'user-valid': (el: Element) => isUserValid(el),
  'user-invalid': (el: Element) => isUserInvalid(el),
  'in-range': (el: Element) => isInRange(el),
  'out-of-range': (el: Element) => isOutOfRange(el),
  'placeholder-shown': (el: Element) => placeholderShown(el),
  indeterminate: (el: Element) => isIndeterminate(el),
  default: (el: Element) => isDefault(el),
  'read-only': ':-rx-read-only',
  'read-write': ':-rx-read-write',
  '-rx-read-only': (el: Element) => isReadOnly(el),
  '-rx-read-write': (el: Element) => isReadWrite(el),
  // a checkbox's or a radio's `checked`, as css-select has it, and an
  // option's selectedness, as it has not (`optionChecked`)
  checked:
    ':is(:is(input[type=radio], input[type=checkbox])[checked], option:-rx-option-checked)',
  '-rx-option-checked': (el: Element) => optionChecked(el),
  // a link is an `<a>` or an `<area>` with an `href`, and no `<link>`
  // (HTML 16.1, `:link`, `:any-link`)
  'any-link': ':is(a, area):-rx-link',
  link: ':is(a, area):-rx-link:not(:visited)',
  '-rx-link': (el: Element) => hasHref(el),
  // a control is required only where `required` applies to its type: no
  // hidden input, button, range or colour well (HTML 4.10.5.3.4)
  required:
    ':is(input:not([type=hidden i], [type=range i], [type=color i], [type=submit i], [type=image i], [type=reset i], [type=button i]), select, textarea)[required]',
  optional: ':is(input, select, textarea):not(:required)',
  disabled: ':-rx-disabled',
  enabled: ':-rx-enabled',
  '-rx-disabled': (el: Element) => isActuallyDisabled(el),
  '-rx-enabled': (el: Element) => isEnabled(el),
  // nothing here fills a form in
  autofill: (_el: Element) => false,
  '-webkit-autofill': (_el: Element) => false,
  // case-sensitive, as a custom element's states are, and its argument
  // one identifier (`argumentFits`); a direction's is ASCII case-insensitive
  state: (el: Element, name?: string | null) =>
    hasCustomState(el, (name ?? '').trim()),
  dir: (el: Element, direction?: string | null) =>
    directionOf(el) === (direction ?? '').trim().toLowerCase(),
};

/**
 * What a rule can read of a field that what it holds decides, in a number
 * to compare: a keystroke tells the cascade only where this moves, since a
 * refresh per keystroke would restyle for what changed no answer. Direction
 * too, a field with `dir=auto` taking it from its text.
 */
export function controlAnswers(el: Element): number {
  return (
    (isValid(el) ? 1 : 0) |
    (isInRange(el) ? 2 : 0) |
    (isOutOfRange(el) ? 4 : 0) |
    (placeholderShown(el) ? 8 : 0) |
    (directionOf(el) === 'rtl' ? 16 : 0)
  );
}
