import { Dashboard } from "@/pages/Dashboard";
import { ErrorBoundary } from "@/components/ui";

export function App() {
  return (
    <ErrorBoundary
      title="Application Error"
      description="Project Bhoomi encountered an unexpected error. Retry to restore the dashboard workspace."
      className="m-6 mx-auto max-w-xl"
    >
      <Dashboard />
    </ErrorBoundary>
  );
}

export default App;
