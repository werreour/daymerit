export function attachCalendarShape(widget: HTMLElement) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  const path = document.createElementNS(namespace, 'path');
  svg.classList.add('calendar-shape');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(path);
  widget.prepend(svg);

  function draw() {
    const box = widget.getBoundingClientRect();
    const relative = (node: Element | null) => {
      const rect = node?.getBoundingClientRect() || new DOMRect();
      return { x: rect.x - box.x, y: rect.y - box.y, width: rect.width, height: rect.height };
    };
    const header = relative(widget.querySelector('.calendar-head'));
    const month = relative(widget.querySelector('.planner-bookmark'));
    const tabs = [...widget.querySelectorAll('.week-bookmark')].map(relative).reverse();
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
    svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    path.setAttribute('d', commands.join(' '));
  }
  draw();
  new ResizeObserver(draw).observe(widget);
}
