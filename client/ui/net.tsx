import { Component, type ReactNode } from 'react'
import { Button } from './controls.tsx'
import { Empty } from './data.tsx'
import { t } from '../app/i18n.ts'

/** Catches what breaks inside, so that everything around it keeps working. A new `at` tries again; `part` is for less than a page. */
export class Net extends Component<{ children: ReactNode; at?: string; part?: boolean }, { broken: boolean }> {
  override state = { broken: false }
  static getDerivedStateFromError = () => ({ broken: true })
  override componentDidUpdate(before: { at?: string }) {
    if (before.at !== this.props.at && this.state.broken) this.setState({ broken: false })
  }
  override render() {
    if (!this.state.broken) return this.props.children
    const { part } = this.props
    return (
      <div style={{ padding: part ? 0 : 24 }}>
        <Empty small={part} icon="alert" title={part ? t('This part could not be drawn.') : t('This page could not be drawn.')} note={t('Your data is safe. Load the page again.')}>
          <Button onClick={() => location.reload()} icon="refresh">{t('Load again')}</Button>
        </Empty>
      </div>
    )
  }
}
