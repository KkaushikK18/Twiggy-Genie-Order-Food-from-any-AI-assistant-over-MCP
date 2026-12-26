import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { navigate } from '../../services/router.js';

interface Props {
  children: ReactNode;
  resetKey?: string;
}

interface State {
  hasError: boolean;
  prevResetKey?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, prevResetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { hasError: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.prevResetKey) {
      return { hasError: false, prevResetKey: props.resetKey };
    }
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Twiggy UI error:', error, info.componentStack);
  }

  private retry = () => {
    this.setState({ hasError: false });
  };

  private goHome = () => {
    this.setState({ hasError: false });
    navigate('/');
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="page-width content">
        <div className="empty-results error-state" role="alert">
          <RefreshCw size={20} />
          <strong>Something went wrong</strong>
          <span>We hit an unexpected problem while showing this page. Your bag and orders are safe.</span>
          <div className="modal-actions">
            <button type="button" onClick={this.retry}>
              Try again
            </button>
            <button type="button" className="secondary-button" onClick={this.goHome}>
              Back to home
            </button>
          </div>
        </div>
      </div>
    );
  }
}
