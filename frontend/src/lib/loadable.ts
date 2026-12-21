import {
  createElement,
  lazy,
  useState,
  type ComponentProps,
  type ElementType,
} from 'react';

/**
 * Lazy component with a shared preload promise.
 *
 * React.lazy always suspends on first render, even when its chunk is already in
 * memory, and React keeps a revealed Suspense fallback for at least ~300 ms. Once
 * the chunk has been preloaded (startup preload, hover/focus intent prefetch, or a
 * previous visit), this renders the resolved component directly, so navigation
 * shows content without a skeleton flash or the throttle delay.
 *
 * The component type is fixed per mount, so a chunk resolving mid-render never
 * remounts an already-rendered page.
 */
export function loadable<T extends Exclude<ElementType, string>>(
  load: () => Promise<{ default: T }>,
) {
  let pending: Promise<{ default: T }> | undefined;
  let resolved: T | undefined;
  const preload = () =>
    (pending ??= load().then(
      (module) => {
        resolved = module.default;
        return module;
      },
      (error: unknown) => {
        pending = undefined;
        throw error;
      },
    ));
  const Lazy = lazy(preload) as ElementType;
  function Loadable(props: ComponentProps<T>) {
    const [Component] = useState<ElementType>(() => (resolved as ElementType | undefined) ?? Lazy);
    return createElement(Component, props);
  }
  return Object.assign(Loadable, { preload });
}
