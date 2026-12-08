import { useState, type FormEvent } from 'react';
import { extractApiError } from '../../api/errors';
import { useAuth } from '../../contexts/auth-context';
import { OrganizationType } from '../../types/api';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';

export function CreateOrganizationModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { createOrganization } = useAuth();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [orgType, setOrgType] = useState<OrganizationType>(
    OrganizationType.BUSINESS,
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Organization name must be at least 2 characters.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await createOrganization({
        name: name.trim(),
        ...(slug.trim() ? { slug: slug.trim().toLowerCase() } : {}),
        type: orgType,
      });
      setName('');
      setSlug('');
      setOrgType(OrganizationType.BUSINESS);
      onClose();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create organization workspace"
      description="Each workspace isolates locations, reviews, team roles, and billing."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}

        <Input
          id="create-org-name"
          label="Organization name"
          placeholder="Acme Dental Group"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          minLength={2}
          maxLength={120}
        />

        <Input
          id="create-org-slug"
          label="Workspace slug (optional)"
          placeholder="acme-dental-group"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          hint="Lowercase letters, numbers, and hyphens only. Auto-generated if left blank."
          pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
        />

        <div>
          <label
            htmlFor="create-org-type"
            className="mb-1.5 block text-xs font-medium text-[#17191E]"
          >
            Workspace model
          </label>
          <select
            id="create-org-type"
            value={orgType}
            onChange={(e) => setOrgType(e.target.value as OrganizationType)}
            className="w-full rounded-lg border border-[#D9D6CE] bg-white px-3 py-2 text-sm text-[#17191E] focus:border-[#0F766E] focus:outline-none"
          >
            <option value={OrganizationType.BUSINESS}>
              BUSINESS — Self-service business owner
            </option>
            <option value={OrganizationType.AGENCY}>
              AGENCY — Manage multiple client businesses
            </option>
          </select>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" isLoading={submitting}>
            Create workspace
          </Button>
        </div>
      </form>
    </Modal>
  );
}
