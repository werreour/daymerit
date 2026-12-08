import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

function relativeRect(node: Element | null, box: DOMRect) {
  const rect = node?.getBoundingClientRect() || new DOMRect();
  return { x: rect.x - box.x, y: rect.y - box.y, width: rect.width, height: rect.height };
}

function buildCalendarPath(widget: HTMLElement): { viewBox: string; d: string } | null {
  const box = widget.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) {
    return null;
  }
  const header = relativeRect(widget.querySelector('.calendar-head'), box);
  const month = relativeRect(widget.querySelector('.planner-bookmark'), box);
  const tabs = [...widget.querySelectorAll('.week-bookmark')]
    .map((node) => relativeRect(node, box))
    .reverse();

  const left = 0;
  const right = box.width;
  const bottom = box.height;
  const top = header.y;
  const radius = 16;
  const commands = [
    `M ${left + radius} ${top}`,
    `H ${month.x - 4}`,
    `Q ${month.x} ${top} ${month.x} ${top - 4}`,
    `V ${month.y + 9}`,
    `Q ${month.x} ${month.y} ${month.x + 9} ${month.y}`,
    `H ${month.x + month.width - 9}`,
    `Q ${month.x + month.width} ${month.y} ${month.x + month.width} ${month.y + 9}`,
    `V ${top - 4}`,
    `Q ${month.x + month.width} ${top} ${month.x + month.width + 4} ${top}`,
    `H ${right - radius}`,
    `Q ${right} ${top} ${right} ${top + radius}`,
    `V ${bottom - radius}`,
    `Q ${right} ${bottom} ${right - radius} ${bottom}`,
    `H ${radius}`,
    `Q 0 ${bottom} 0 ${bottom - radius}`,
  ];
  for (const tab of tabs) {
    const end = tab.y + tab.height;
    commands.push(
      `V ${end + 4}`,
      `Q 0 ${end} -4 ${end}`,
      `H ${tab.x + 8}`,
      `Q ${tab.x} ${end} ${tab.x} ${end - 8}`,
      `V ${tab.y + 8}`,
      `Q ${tab.x} ${tab.y} ${tab.x + 8} ${tab.y}`,
      'H -4',
      `Q 0 ${tab.y} 0 ${tab.y - 4}`,
    );
  }
  commands.push(`V ${top + radius}`, `Q 0 ${top} ${radius} ${top}`, 'Z');
  return { viewBox: `0 0 ${box.width} ${box.height}`, d: commands.join(' ') };
}

export function useCalendarShape(
  widgetRef: RefObject<HTMLElement | null>,
  svgRef: RefObject<SVGSVGElement | null>,
  pathRef: RefObject<SVGPathElement | null>,
  active: boolean,
  redrawKey: string,
) {
  useLayoutEffect(() => {
    const widget = widgetRef.current;
    const svg = svgRef.current;
    const path = pathRef.current;
    if (!active || !widget || !svg || !path) {
      return;
    }
    const draw = () => {
      const next = buildCalendarPath(widget);
      if (!next) {
        return;
      }
      svg.setAttribute('viewBox', next.viewBox);
      path.setAttribute('d', next.d);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(widget);
    const bookmark = widget.querySelector('.planner-bookmark');
    if (bookmark) {
      observer.observe(bookmark);
    }
    return () => observer.disconnect();
  }, [active, redrawKey, widgetRef, svgRef, pathRef]);
}
