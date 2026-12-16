import { Component, type ReactNode } from 'react';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import type { DesktopMessageId } from '../../../../packages/shared/i18n/locales/desktop.en';

class Boundary extends Component<
  { children: ReactNode; t: (id: DesktopMessageId) => string },
  { message: string; recovering: boolean; recoveryError: string }
> {
  override state = { message: '', recovering: false, recoveryError: '' };

  private mounted = false;

  private recoveryPending = false;

  override componentDidMount() {
    this.mounted = true;
  }

  override componentWillUnmount() {
    this.mounted = false;
  }

  private recover = async () => {
    if (this.recoveryPending) return;
    this.recoveryPending = true;
    this.setState({ recovering: true, recoveryError: '' });
    try {
      await window.studio.recoverRenderer();
      // Success replaces this document. Do not re-enable the old fatal screen
      // in the IPC response/reload interval or fall back to blocked navigation.
    } catch {
      this.recoveryPending = false;
      if (this.mounted)
        this.setState({
          recovering: false,
          recoveryError: this.props.t('desktop.errorBoundary.recoveryFailed'),
        });
    }
  };

  static getDerivedStateFromError(error: Error) {
    return { message: error.message || '未知界面错误' };
  }

  override render() {
    if (!this.state.message) return this.props.children;
    return (
      <div className='fatal' role='alert'>
        <h2>{this.props.t('desktop.errorBoundary.title')}</h2>
        <p>{this.state.message}</p>
        <p>{this.props.t('desktop.errorBoundary.unsaved')}</p>
        <p>{this.props.t('desktop.errorBoundary.running')}</p>
        {this.state.recoveryError && (
          <p className='error-text' role='status'>
            {this.state.recoveryError}
          </p>
        )}
        <button className='secondary' disabled={this.state.recovering} onClick={() => void this.recover()}>
          {this.state.recovering
            ? this.props.t('desktop.errorBoundary.recovering')
            : this.props.t('desktop.errorBoundary.reload')}
        </button>
      </div>
    );
  }
}

export function ErrorBoundary({ children }: { children: ReactNode }) {
  const t = useDesktopMessage();
  return <Boundary t={t}>{children}</Boundary>;
}
