export type PreviewNavId =
  | 'dashboard'
  | 'businesses'
  | 'business-workspace'
  | 'google-accounts'
  | 'locations'
  | 'reviews'
  | 'ai-assistant'
  | 'approval-queue'
  | 'publishing-history'
  | 'automation-overview'
  | 'automation'
  | 'posts'
  | 'media'
  | 'analytics'
  | 'users'
  | 'activity'
  | 'settings';

export type PreviewBusinessTabId =
  | 'overview'
  | 'locations'
  | 'reviews'
  | 'posts'
  | 'media'
  | 'analytics'
  | 'team'
  | 'subscription'
  | 'activity'
  | 'settings';

export interface PreviewBusiness {
  id: string;
  name: string;
  category: string;
  city: string;
  status: 'ACTIVE';
  googleStatus: 'SYNCED' | 'PARTIAL';
  googleEmail: string;
  locationsCount: number;
  verifiedCount: number;
  reviewsCount: number;
  avgRating: number;
  pendingReplies: number;
  websiteClicks: number;
  phoneCalls: number;
  directions: number;
  bookings: number;
  lastSynced: string;
}

export interface PreviewLocation {
  id: string;
  businessId: string;
  businessName: string;
  name: string;
  address: string;
  verification: 'VERIFIED' | 'UNVERIFIED';
  rating: number;
  reviewsCount: number;
  postsCount: number;
  mediaCount: number;
}

export const PREVIEW_BUSINESSES: PreviewBusiness[] = [
  {
    id: 'demo-apex-dental',
    name: 'Apex Dental Studio (Sample)',
    category: 'Healthcare · Dental Clinic',
    city: 'Austin, TX',
    status: 'ACTIVE',
    googleStatus: 'SYNCED',
    googleEmail: 'gbp-ops@apexdental-demo.example',
    locationsCount: 3,
    verifiedCount: 3,
    reviewsCount: 412,
    avgRating: 4.8,
    pendingReplies: 6,
    websiteClicks: 1240,
    phoneCalls: 486,
    directions: 615,
    bookings: 194,
    lastSynced: '14 mins ago',
  },
  {
    id: 'demo-harbor-roasters',
    name: 'Harbor Bistro & Roasters (Sample)',
    category: 'Hospitality · Cafe & Bakery',
    city: 'Seattle, WA',
    status: 'ACTIVE',
    googleStatus: 'SYNCED',
    googleEmail: 'listings@harborbistro-demo.example',
    locationsCount: 2,
    verifiedCount: 2,
    reviewsCount: 328,
    avgRating: 4.6,
    pendingReplies: 4,
    websiteClicks: 890,
    phoneCalls: 312,
    directions: 742,
    bookings: 118,
    lastSynced: '28 mins ago',
  },
  {
    id: 'demo-summit-auto',
    name: 'Summit Motors Service (Sample)',
    category: 'Automotive · Repair & Care',
    city: 'Denver, CO',
    status: 'ACTIVE',
    googleStatus: 'PARTIAL',
    googleEmail: 'service@summitcare-demo.example',
    locationsCount: 2,
    verifiedCount: 1,
    reviewsCount: 195,
    avgRating: 4.5,
    pendingReplies: 5,
    websiteClicks: 530,
    phoneCalls: 274,
    directions: 398,
    bookings: 64,
    lastSynced: '1 hour ago',
  },
];

export const PREVIEW_LOCATIONS: PreviewLocation[] = [
  {
    id: 'loc-apex-downtown',
    businessId: 'demo-apex-dental',
    businessName: 'Apex Dental Studio (Sample)',
    name: 'Downtown Austin Clinic',
    address: '410 Congress Ave, Austin, TX',
    verification: 'VERIFIED',
    rating: 4.9,
    reviewsCount: 214,
    postsCount: 18,
    mediaCount: 42,
  },
  {
    id: 'loc-apex-westlake',
    businessId: 'demo-apex-dental',
    businessName: 'Apex Dental Studio (Sample)',
    name: 'Westlake Orthodontic Suite',
    address: '3200 Bee Cave Rd, Austin, TX',
    verification: 'VERIFIED',
    rating: 4.7,
    reviewsCount: 198,
    postsCount: 14,
    mediaCount: 31,
  },
  {
    id: 'loc-harbor-waterfront',
    businessId: 'demo-harbor-roasters',
    businessName: 'Harbor Bistro & Roasters (Sample)',
    name: 'Pier 54 Espresso Bar',
    address: '1101 Alaskan Way, Seattle, WA',
    verification: 'VERIFIED',
    rating: 4.7,
    reviewsCount: 205,
    postsCount: 22,
    mediaCount: 54,
  },
  {
    id: 'loc-summit-north',
    businessId: 'demo-summit-auto',
    businessName: 'Summit Motors Service (Sample)',
    name: 'Northgate Service Bay',
    address: '8420 N Washington St, Denver, CO',
    verification: 'VERIFIED',
    rating: 4.6,
    reviewsCount: 195,
    postsCount: 9,
    mediaCount: 19,
  },
];

export const PREVIEW_REVIEWS = [
  {
    id: 'rev-1',
    businessId: 'demo-apex-dental',
    locationId: 'loc-apex-downtown',
    locationName: 'Downtown Austin Clinic',
    author: 'Maya Lin (Sample)',
    rating: 5,
    comment: 'Quick check-in and very clear explanation of the treatment plan. Front desk was warm and helpful.',
    status: 'PENDING_APPROVAL',
    draft: 'Thank you so much for sharing your visit experience, Maya! Our Downtown Austin team appreciates your trust.',
    date: '2 hours ago',
  },
  {
    id: 'rev-2',
    businessId: 'demo-harbor-roasters',
    locationId: 'loc-harbor-waterfront',
    locationName: 'Pier 54 Espresso Bar',
    author: 'Jordan Hayes (Sample)',
    rating: 4,
    comment: 'Great pour-over coffee and fast morning pickup, though weekend seating fills up quickly.',
    status: 'AI_DRAFTED',
    draft: 'Thanks for stopping by Pier 54, Jordan! Glad you enjoyed the pour-over, and we are adding extra patio seating soon.',
    date: '5 hours ago',
  },
  {
    id: 'rev-3',
    businessId: 'demo-summit-auto',
    locationId: 'loc-summit-north',
    locationName: 'Northgate Service Bay',
    author: 'Devon Brooks (Sample)',
    rating: 3,
    comment: 'Inspection was thorough, but checkout took 20 minutes longer than estimated.',
    status: 'NEW',
    draft: 'Thank you for your feedback, Devon. We appreciate your patience and are streamlining our checkout handoff.',
    date: 'Yesterday',
  },
];

export const PREVIEW_POSTS = [
  {
    id: 'post-1',
    businessId: 'demo-apex-dental',
    title: 'Autumn Whitening Consultation Special',
    type: 'OFFER',
    status: 'SCHEDULED',
    source: 'Workspace',
    scheduleLabel: 'Tomorrow · 10:00 AM IST',
    summary: 'Book a seasonal checkup and digital smile scan at our Downtown Austin clinic with flexible evening hours.',
  },
  {
    id: 'post-2',
    businessId: 'demo-harbor-roasters',
    title: 'Single-Origin Winter Roast Arrival',
    type: 'UPDATE',
    status: 'LIVE',
    source: 'Google Imported',
    scheduleLabel: 'Synced · Google Live',
    summary: 'Fresh Ethiopian heirloom roast now pouring daily at Pier 54 Espresso Bar alongside warm sourdough pastries.',
  },
  {
    id: 'post-3',
    businessId: 'demo-summit-auto',
    title: 'Pre-Winter Brake & Battery Check',
    type: 'EVENT',
    status: 'PENDING_APPROVAL',
    source: 'AI Draft',
    scheduleLabel: 'Awaiting manager sign-off',
    summary: 'Complimentary 18-point cold-weather battery & tire tread inspection available all week at Northgate.',
  },
];

export const PREVIEW_NOTIFICATIONS = [
  {
    id: 'n-1',
    title: 'Review reply requires approval',
    category: 'REVIEWS',
    time: '12 mins ago',
    unread: true,
    target: 'approval-queue' as PreviewNavId,
  },
  {
    id: 'n-2',
    title: 'Google data synchronization completed',
    category: 'GOOGLE',
    time: '28 mins ago',
    unread: true,
    target: 'google-accounts' as PreviewNavId,
  },
  {
    id: 'n-3',
    title: 'Scheduled post queued for tomorrow',
    category: 'POSTS',
    time: '1 hour ago',
    unread: false,
    target: 'posts' as PreviewNavId,
  },
];

export const PREVIEW_USERS = [
  {
    id: 'u-1',
    name: 'Elena Vance (Sample)',
    email: 'elena.vance@meridian-demo.example',
    role: 'PLATFORM_MANAGER',
    scope: '2 Assigned Businesses · 5 Locations',
    status: 'ACTIVE',
  },
  {
    id: 'u-2',
    name: 'Marcus Reid (Sample)',
    email: 'marcus.reid@meridian-demo.example',
    role: 'BUSINESS_MANAGER',
    scope: 'Apex Dental Studio (Sample)',
    status: 'ACTIVE',
  },
  {
    id: 'u-3',
    name: 'Priya Nair (Sample)',
    email: 'priya.nair@meridian-demo.example',
    role: 'BUSINESS_STAFF',
    scope: 'Harbor Bistro & Roasters (Sample)',
    status: 'ACTIVE',
  },
];

export const PREVIEW_RATING_DIST = [
  { star: '5★', count: 582, pct: 62 },
  { star: '4★', count: 224, pct: 24 },
  { star: '3★', count: 76, pct: 8 },
  { star: '2★', count: 31, pct: 3 },
  { star: '1★', count: 22, pct: 2 },
];

export const PREVIEW_WEEKLY_SERIES = [
  { label: 'Mon', reviews: 18, replies: 16 },
  { label: 'Tue', reviews: 24, replies: 22 },
  { label: 'Wed', reviews: 21, replies: 20 },
  { label: 'Thu', reviews: 29, replies: 27 },
  { label: 'Fri', reviews: 34, replies: 31 },
  { label: 'Sat', reviews: 26, replies: 23 },
  { label: 'Sun', reviews: 19, replies: 18 },
];
