import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/common/PageStates';

export default function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        title="Page not found"
        description="The page you are looking for does not exist."
        action={
          <Button size="sm" asChild>
            <Link to="/">Back to Dashboard</Link>
          </Button>
        }
      />
    </Card>
  );
}
