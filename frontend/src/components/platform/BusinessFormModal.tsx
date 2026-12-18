import { useState, type FormEvent } from 'react';
import { extractApiError } from '../../api/errors';
import { platformApiService } from '../../api/platform.api';
import {
  OrganizationStatus,
  OrganizationType,
  type Organization,
} from '../../types/api';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Input, Select, Textarea } from '../ui/Input';
import { Modal } from '../ui/Modal';

function BusinessFormInner({
  mode,
  initialBusiness,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  initialBusiness?: Organization | null;
  onClose: () => void;
  onSaved: (saved: Organization) => Promise<void> | void;
}) {
  const isEdit = mode === 'edit' && Boolean(initialBusiness);

  const [name, setName] = useState(isEdit ? initialBusiness!.name : '');
  const [slug, setSlug] = useState(isEdit ? initialBusiness!.slug : '');
  const [type, setType] = useState<OrganizationType>(
    isEdit ? initialBusiness!.type : OrganizationType.BUSINESS,
  );
  const [status, setStatus] = useState<OrganizationStatus>(
    isEdit ? initialBusiness!.status : OrganizationStatus.ACTIVE,
  );
  const [category, setCategory] = useState(
    isEdit ? (initialBusiness!.category ?? '') : '',
  );
  const [contactName, setContactName] = useState(
    isEdit ? (initialBusiness!.contactName ?? '') : '',
  );
  const [contactEmail, setContactEmail] = useState(
    isEdit ? (initialBusiness!.contactEmail ?? '') : '',
  );
  const [contactPhone, setContactPhone] = useState(
    isEdit ? (initialBusiness!.contactPhone ?? '') : '',
  );
  const [websiteUrl, setWebsiteUrl] = useState(
    isEdit ? (initialBusiness!.websiteUrl ?? '') : '',
  );
  const [city, setCity] = useState(
    isEdit ? (initialBusiness!.city ?? '') : '',
  );
  const [country, setCountry] = useState(
    isEdit ? (initialBusiness!.country ?? '') : '',
  );
  const [notes, setNotes] = useState(
    isEdit ? (initialBusiness!.notes ?? '') : '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let saved: Organization;
      if (mode === 'create') {
        saved = await platformApiService.createBusiness({
          name: name.trim(),
          ...(slug.trim() ? { slug: slug.trim().toLowerCase() } : {}),
          type,
          ...(category.trim() ? { category: category.trim() } : {}),
          ...(contactName.trim() ? { contactName: contactName.trim() } : {}),
          ...(contactEmail.trim()
            ? { contactEmail: contactEmail.trim().toLowerCase() }
            : {}),
          ...(contactPhone.trim() ? { contactPhone: contactPhone.trim() } : {}),
          ...(websiteUrl.trim() ? { websiteUrl: websiteUrl.trim() } : {}),
          ...(city.trim() ? { city: city.trim() } : {}),
          ...(country.trim() ? { country: country.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        });
      } else if (initialBusiness) {
        saved = await platformApiService.updateBusiness(initialBusiness.id, {
          name: name.trim(),
          type,
          status,
          category: category.trim(),
          contactName: contactName.trim(),
          contactEmail: contactEmail.trim().toLowerCase(),
          contactPhone: contactPhone.trim(),
          websiteUrl: websiteUrl.trim(),
          city: city.trim(),
          country: country.trim(),
          notes: notes.trim(),
        });
      } else {
        return;
      }

      await onSaved(saved);
      onClose();
    } catch (err) {
      setError(extractApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="max-h-[58vh] space-y-3.5 overflow-y-auto pr-1 sm:max-h-[66vh]">
        {error && <Alert tone="error">{error}</Alert>}

      <Input
        id="business-name"
        label="Business / Client Name *"
        placeholder="e.g. ABC Restaurant"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        minLength={2}
        maxLength={120}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          id="business-slug"
          label="URL Slug"
          placeholder="auto-generated-if-empty"
          value={slug}
          disabled={mode === 'edit'}
          onChange={(e) => setSlug(e.target.value)}
          hint={
            mode === 'edit'
              ? 'Immutable identifier'
              : 'Lowercase letters, digits & hyphens'
          }
        />

        <Select
          id="business-type"
          label="Workspace Type"
          value={type}
          onChange={(e) => setType(e.target.value as OrganizationType)}
        >
          <option value={OrganizationType.BUSINESS}>
            BUSINESS (Single Brand)
          </option>
          <option value={OrganizationType.AGENCY}>
            AGENCY (Sub-Clients)
          </option>
        </Select>
      </div>

      <div className={mode === 'edit' ? 'grid gap-3 sm:grid-cols-2' : ''}>
        <Input
          id="business-category"
          label="Industry / Category"
          placeholder="e.g. Restaurant, Hospital, Hotel"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          maxLength={80}
        />

        {mode === 'edit' && (
          <Select
            id="business-status"
            label="Lifecycle Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as OrganizationStatus)}
          >
            <option value={OrganizationStatus.ACTIVE}>ACTIVE</option>
            <option value={OrganizationStatus.SUSPENDED}>SUSPENDED</option>
            <option value={OrganizationStatus.ARCHIVED}>ARCHIVED</option>
          </Select>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          id="business-contact-name"
          label="Primary Contact Name"
          placeholder="e.g. Aarav Mehta"
          value={contactName}
          onChange={(e) => setContactName(e.target.value)}
          maxLength={120}
        />

        <Input
          id="business-contact-email"
          type="email"
          label="Contact Email"
          placeholder="contact@business.com"
          value={contactEmail}
          onChange={(e) => setContactEmail(e.target.value)}
          maxLength={160}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          id="business-contact-phone"
          label="Contact Phone"
          placeholder="+91 98765 43210"
          value={contactPhone}
          onChange={(e) => setContactPhone(e.target.value)}
          maxLength={40}
        />

        <Input
          id="business-website"
          type="url"
          label="Website URL"
          placeholder="https://example.com"
          value={websiteUrl}
          onChange={(e) => setWebsiteUrl(e.target.value)}
          maxLength={300}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          id="business-city"
          label="City"
          placeholder="Bengaluru"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          maxLength={100}
        />

        <Input
          id="business-country"
          label="Country"
          placeholder="India"
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          maxLength={100}
        />
      </div>

      <Textarea
        id="business-notes"
        label="Internal Operator Notes"
        placeholder="Onboarding details, GBP verification notes, billing notes..."
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        maxLength={1000}
        className="min-h-20"
      />
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-3">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" isLoading={saving}>
          {mode === 'create' ? 'Create Business' : 'Save Changes'}
        </Button>
      </div>
    </form>
  );
}

export function BusinessFormModal({
  open,
  mode,
  initialBusiness,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  initialBusiness?: Organization | null;
  onClose: () => void;
  onSaved: (saved: Organization) => Promise<void> | void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={mode === 'create' ? 'Onboard New Business' : 'Edit Business Profile'}
      description={
        mode === 'create'
          ? 'Register a new client business workspace under centralized platform management.'
          : 'Update business metadata, primary contact details, or workspace status.'
      }
    >
      {open && (
        <BusinessFormInner
          key={`${mode}:${initialBusiness?.id ?? 'new'}`}
          mode={mode}
          initialBusiness={initialBusiness}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}
