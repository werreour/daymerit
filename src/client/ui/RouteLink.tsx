import type { ComponentChildren } from 'preact';
import type { Route } from '../calendar/model.js';
import { formatRouteHref } from '../calendar/route-url.js';
import { navigationStore } from '../stores/index.js';

export interface RouteLinkProps {
  route: Route;
  href?: string | undefined;
  id?: string | undefined;
  className?: string | undefined;
  title?: string | undefined;
  ariaLabel?: string | undefined;
  ariaCurrent?: 'page' | 'step' | 'location' | 'date' | 'time' | 'true' | 'false' | undefined;
  dataDate?: string | undefined;
  dataWeek?: string | undefined;
  dataEvent?: string | undefined;
  children: ComponentChildren;
}

export function RouteLink({
  route,
  href: providedHref,
  id,
  className,
  title,
  ariaLabel,
  ariaCurrent,
  dataDate,
  dataWeek,
  dataEvent,
  children,
}: RouteLinkProps) {
  const href = providedHref ?? formatRouteHref(route);

  return (
    <a
      id={id}
      class={className}
      href={href}
      data-route=""
      title={title}
      aria-label={ariaLabel}
      aria-current={ariaCurrent}
      data-date={dataDate}
      data-week={dataWeek}
      data-event={dataEvent}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        ) {
          return;
        }
        event.preventDefault();
        navigationStore.navigate(route);
      }}
    >
      {children}
    </a>
  );
}
