import { Component, lazy, Suspense, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'

class ModuleBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <div role="alert" className="notice notice-error">
        Không tải được màn hình. Kiểm tra kết nối rồi thử lại.{' '}
        <button className="button button-secondary" onClick={this.props.onRetry}>
          Thử tải lại màn hình
        </button>
      </div>
    ) : (
      this.props.children
    )
  }
}

// A stable component identity; a new import is attempted only after an explicit retry.
export function deferred<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  const Initial = lazy(load)
  return function Deferred(props: P) {
    const [module, setModule] = useState(() => ({ Component: Initial, revision: 0 }))
    const Loaded = module.Component
    return (
      <ModuleBoundary
        key={module.revision}
        onRetry={() =>
          setModule((value) => ({ Component: lazy(load), revision: value.revision + 1 }))
        }
      >
        <Suspense fallback={<p role="status">Đang tải màn hình…</p>}>
          <Loaded {...props} />
        </Suspense>
      </ModuleBoundary>
    )
  }
}
