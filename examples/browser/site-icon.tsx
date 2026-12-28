// A site's icon at 16 pixels, or a globe where it has none: in a tab, in the
// address bar's suggestions and on the history page.
import type { ReactElement } from 'react';
import { useTheme } from 'react-x11';

import type { TabIcon } from './favicon.js';

/** A globe is a noun, and core's icon set holds none, so it is drawn here.
 *  Drawn on every paint rather than through the paint cache: a cached
 *  one-colour drawing inside a rounded button composites empty (core's
 *  docs/elements.md, `mono`), and three strokes cost nothing to draw
 *  again. */
export function Globe({ size = 16 }: { size?: number }): ReactElement {
  const theme = useTheme() as unknown as { textMuted?: string };
  return (
    <canvas
      style={{ width: size, height: size, flexShrink: 0 }}
      onDraw={(ctx, info) => {
        const c = info.width / 2;
        const r = c - info.scale;
        ctx.strokeStyle = theme.textMuted ?? '#7f8c8d';
        ctx.lineWidth = 1.2 * info.scale;
        ctx.beginPath();
        ctx.arc(c, c, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(c, c, r * 0.45, r, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(c - r, c);
        ctx.lineTo(c + r, c);
        ctx.stroke();
      }}
    />
  );
}

export function SiteIcon({ icon }: { icon: TabIcon | null }): ReactElement {
  if (!icon) return <Globe />;
  if (icon.kind === 'svg') {
    return (
      <svg
        source={icon.source}
        style={{ width: 16, height: 16, flexShrink: 0 }}
      />
    );
  }
  return (
    <image
      src={icon.src}
      cacheKey={icon.key}
      style={{ width: 16, height: 16, flexShrink: 0 }}
    />
  );
}
