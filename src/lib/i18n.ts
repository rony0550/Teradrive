import type { FileCategory, Language } from './types';

export interface Translations {
  appName: string;
  navFeatures: string;
  navSharing: string;
  navSecurity: string;
  navStorage: string;
  signInBtn: string;
  heroTitle: string;
  heroSubtitle: string;
  heroPrimaryCta: string;
  heroNote: string;
  featuresTitle: string;
  feat1Title: string;
  feat1Desc: string;
  feat2Title: string;
  feat2Desc: string;
  feat3Title: string;
  feat3Desc: string;
  feat4Title: string;
  feat4Desc: string;
  footerCopy: string;
  newBtn: string;
  uploadFiles: string;
  uploadFolder: string;
  newFolder: string;
  remoteUpload: string;
  navHome: string;
  navMyDrive: string;
  navRecent: string;
  navStarred: string;
  navShared: string;
  navTrash: string;
  navStorageOverview: string;
  storageUsed: string;
  ofTotal: string;
  searchPlaceholder: string;
  signOut: string;
  all: string;
  folders: string;
  files: string;
  catImage: string;
  catVideo: string;
  catAudio: string;
  catDocument: string;
  catArchive: string;
  catCode: string;
  catOther: string;
  sortName: string;
  sortModified: string;
  sortSize: string;
  sortType: string;
  colName: string;
  colType: string;
  colSize: string;
  colModified: string;
  colActions: string;
  selectedCount: string;
  selectAll: string;
  deselectAll: string;
  clearSelection: string;
  star: string;
  unstar: string;
  rename: string;
  move: string;
  share: string;
  download: string;
  preview: string;
  moveToTrash: string;
  restore: string;
  deleteForever: string;
  emptyTrash: string;
  info: string;
  dropOverlayTitle: string;
  dropOverlaySub: string;
  quickAccess: string;
  recentFiles: string;
  loadSampleFiles: string;
  loadingSamples: string;
  emptyDriveTitle: string;
  emptyDriveDesc: string;
  emptyFolderTitle: string;
  emptyFolderDesc: string;
  emptyStarredTitle: string;
  emptyStarredDesc: string;
  emptyTrashTitle: string;
  emptyTrashDesc: string;
  emptySharedTitle: string;
  emptySharedDesc: string;
  emptySearchTitle: string;
  emptySearchDesc: string;
  folderNameLabel: string;
  folderColorLabel: string;
  create: string;
  save: string;
  cancel: string;
  close: string;
  confirm: string;
  moveHere: string;
  rootFolder: string;
  remoteUrlLabel: string;
  remoteUrlPlaceholder: string;
  remoteNameLabel: string;
  remoteNamePlaceholder: string;
  remoteUploadSubmit: string;
  remoteUploadHelp: string;
  shareTitle: string;
  shareDesc: string;
  copyLink: string;
  copied: string;
  createShareLink: string;
  updateShareLink: string;
  revokeLink: string;
  allowDownloadLabel: string;
  expiryLabel: string;
  expiry24h: string;
  expiry7d: string;
  expiry30d: string;
  expiryNever: string;
  passwordLabel: string;
  passwordPlaceholder: string;
  removePassword: string;
  hasPasswordText: string;
  noPasswordText: string;
  views: string;
  downloads: string;
  active: string;
  revoked: string;
  expired: string;
  never: string;
  storageBreakdownTitle: string;
  storageBreakdownDesc: string;
  usedLabel: string;
  freeLabel: string;
  totalQuotaLabel: string;
  fileCountLabel: string;
  folderCountLabel: string;
  trashedFilesLabel: string;
  inspectorTitle: string;
  locationLabel: string;
  mimeLabel: string;
  sizeLabel: string;
  createdLabel: string;
  modifiedLabel: string;
  shareStatusLabel: string;
  sharedActive: string;
  notShared: string;
  transfersTitle: string;
  uploading: string;
  savingMeta: string;
  completed: string;
  failed: string;
  dismissAll: string;
  confirmDeleteTitle: string;
  confirmDeleteDesc: string;
  confirmEmptyTrashTitle: string;
  confirmEmptyTrashDesc: string;
  sharePageTitle: string;
  sharedBy: string;
  enterPasscode: string;
  unlockBtn: string;
  wrongPasscode: string;
  saveToMyDrive: string;
  savedToMyDrive: string;
  goToMyDrive: string;
  downloadDisabled: string;
  linkUnavailableTitle: string;
  linkUnavailableDesc: string;
  noPreviewTitle: string;
  noPreviewDesc: string;
  truncatedNote: string;
  toastFolderCreated: string;
  toastRenamed: string;
  toastMoved: string;
  toastTrashed: string;
  toastRestored: string;
  toastDeleted: string;
  toastTrashEmptied: string;
  toastShareCreated: string;
  toastShareUpdated: string;
  toastShareRevoked: string;
  toastLinkCopied: string;
  toastSamplesLoaded: string;
  toastRemoteUploaded: string;
  toastErrorGeneric: string;
  navSharedWithMe: string;
  emptySharedWithMeTitle: string;
  emptySharedWithMeDesc: string;
  makeCopy: string;
  downloadZip: string;
  preparingZip: string;
  folderShareTitle: string;
  folderShareDesc: string;
  folderSharesHeading: string;
  fileSharesHeading: string;
  downloadAllZip: string;
  filesInside: string;
  teamAccessTitle: string;
  inviteEmailPlaceholder: string;
  roleViewer: string;
  roleEditor: string;
  inviteBtn: string;
  removeAccess: string;
  noCollaborators: string;
  versionHistoryTitle: string;
  uploadNewVersion: string;
  restoreVersion: string;
  noVersions: string;
  openFolder: string;
  toastCopied: string;
  toastVersionUploaded: string;
  toastVersionRestored: string;
  toastCollabAdded: string;
  toastCollabRemoved: string;
  toastFolderStarred: string;
  toastZipStarted: string;
  toastChunkFailed: string;
  dropToMoveHint: string;
  navPricing: string;
  navPlans: string;
  grpWorkspace: string;
  grpCollaboration: string;
  grpSystem: string;
  upgradePlan: string;
  managePlan: string;
  currentPlan: string;
  monthly: string;
  yearly: string;
  save20: string;
  perMonth: string;
  billedYearly: string;
  billedMonthly: string;
  recommended: string;
  pricingTitle: string;
  pricingSubtitle: string;
  requestUpgrade: string;
  cancelRequest: string;
  comparePlansTitle: string;
  colFeature: string;
  colStorageQuota: string;
  colMaxUpload: string;
  colVersions: string;
  colSharing: string;
  colSupport: string;
  paymentMethodLabel: string;
  myRequestsTitle: string;
  statusPending: string;
  statusApproved: string;
  statusRejected: string;
  toastRequestSent: string;
  toastRequestCancelled: string;
  toastQuotaExceeded: string;
  searchShortcutHint: string;
  collapseSidebar: string;
  expandSidebar: string;
  billingNote: string;
  planFreeLabel: string;
  noRequestsYet: string;
  upgradeModalTitle: string;
  upgradeModalDesc: string;
  planSelectedLabel: string;
  totalPayableLabel: string;
  activePlanTitle: string;
  payPayoza: string;
  payozaPayBtn: string;
  payozaCreatingCheckout: string;
  payozaNotConfiguredNotice: string;
  payozaWebhookPendingNotice: string;
  payozaOpenCheckout: string;
  payozaPaymentConfirmed: string;
  payozaPaymentFailed: string;
  payozaCheckingStatus: string;
  payozaCheckStatusBtn: string;
  payozaOrderLabel: string;
  payozaVerifiedOrdersTitle: string;
  payozaNoOrdersYet: string;
  payozaOtpInstruction: string;
  payozaOtpLabel: string;
  payozaOtpPlaceholder: string;
  payozaVerifyOtpBtn: string;
  payozaVerifyingOtp: string;
  payozaOpenOtpDashboard: string;
  payozaReceiptLabel: string;
  payozaTransactionLabel: string;
  payozaEmailLabel: string;
  payozaEmailPlaceholder: string;
  payozaEmailInvalid: string;
  payozaResetTimer: string;
  accountSuspendedError: string;
  navAdmin: string;
  grpAdmin: string;
  adminTitle: string;
  adminSubtitle: string;
  adminTabOverview: string;
  adminTabPayments: string;
  adminTabUsers: string;
  adminTabFiles: string;
  adminTabSettings: string;
  adminTabAudit: string;
  adminLockTitle: string;
  adminLockDesc: string;
  adminPasscodeLabel: string;
  adminPasscodePlaceholder: string;
  adminUnlockBtn: string;
  adminUnlockError: string;
  adminApproveBtn: string;
  adminRejectBtn: string;
  adminSuspendBtn: string;
  adminActivateBtn: string;
  adminSuspendedTag: string;
  adminActiveTag: string;
  adminDeleteUserBtn: string;
  adminDeleteUserConfirm: string;
  adminUserDeleted: string;
  adminSaveSettings: string;
  adminSettingsSaved: string;
  adminSetupStatusTitle: string;
  adminConfigured: string;
  adminNotConfigured: string;
  adminR2Label: string;
  adminPasscodeStatusLabel: string;
  adminPayozaLabel: string;
  adminPayozaWebhookLabel: string;
  adminTotalUsers: string;
  adminTotalStorage: string;
  adminPendingRequests: string;
  adminTotalFiles: string;
  adminActiveShares: string;
  adminStorageBackend: string;
  adminNoPendingRequests: string;
  adminNoUsers: string;
  adminNoFiles: string;
  adminNoAudit: string;
  adminDeleteFileConfirm: string;
  adminSearchUsers: string;
  adminSearchFiles: string;
  adminFilterAll: string;
  adminActionNotePlaceholder: string;
  adminQuotaUpdated: string;
  adminStatusUpdated: string;
  adminRequestApproved: string;
  adminRequestRejected: string;
  adminFileDeleted: string;
  adminInstructionsEnLabel: string;
  adminLockSession: string;
  adminSyncProfileBtn: string;
  adminSyncedToProfile: string;
  navDeveloperApi: string;
  devTitle: string;
  devSubtitle: string;
  devBaseUrlLabel: string;
  devBackendLabel: string;
  devApiQuotaLabel: string;
  devApiFilesCountLabel: string;
  devCreateKeyTitle: string;
  devKeyNameLabel: string;
  devKeyNamePlaceholder: string;
  devAllowedOriginsLabel: string;
  devAllowedOriginsPlaceholder: string;
  devAllowedOriginsHint: string;
  devScopesLabel: string;
  devScopeUpload: string;
  devScopeRead: string;
  devScopeDelete: string;
  devCreateKeyBtn: string;
  devCreatingKey: string;
  devNewKeyWarningTitle: string;
  devNewKeyWarningDesc: string;
  devKeysTitle: string;
  devNoKeysYet: string;
  devKeyPrefixLabel: string;
  devKeyUsageLabel: string;
  devKeyDisable: string;
  devKeyEnable: string;
  devKeyDelete: string;
  devKeyDeleted: string;
  devKeyCreated: string;
  devKeyUpdated: string;
  devSnippetsTitle: string;
  devSnippetsDesc: string;
  devFilesTitle: string;
  devNoFilesYet: string;
  devCopyCdnUrl: string;
  devCopyStreamUrl: string;
  devPublicBadge: string;
  devPrivateBadge: string;
  devFileDeleted: string;
  devTestUploadTitle: string;
  devTestUploadDesc: string;
  devTestSelectKey: string;
  devTestUploadBtn: string;
}

const en: Translations = {
  appName: 'TeraDrive',
  navFeatures: 'Features',
  navSharing: 'Sharing',
  navSecurity: 'Security',
  navStorage: 'Storage',
  signInBtn: 'Get Started',
  heroTitle: 'Every file, video, and memory in one fast cloud workspace.',
  heroSubtitle:
    'Combine the organized folder structure of Google Drive with smooth video streaming, passcode-protected share links, and flexible plans starting at 1 GB free up to 500 GB.',
  heroPrimaryCta: 'Get Started',
  heroNote: '1 GB free starter · Plans up to 500 GB · Private access controls',
  featuresTitle: 'Built for everyday cloud file management',
  feat1Title: 'Drag-and-drop & remote URL upload',
  feat1Desc: 'Upload multiple files, entire folders, or fetch public URLs straight into your drive.',
  feat2Title: 'Inline video streaming & preview',
  feat2Desc: 'Zoom photos, stream videos with HTTP range seeking, and read PDFs or code in the browser.',
  feat3Title: 'Protected share links',
  feat3Desc: 'Add passcodes, expiration timers, and download controls to every shared file link.',
  feat4Title: 'Flexible storage analytics',
  feat4Desc: 'Start with 1 GB free and upgrade seamlessly to 10 GB, 50 GB, 150 GB, or 500 GB as your library grows.',
  footerCopy: '© 2026 TeraDrive · Private Cloud Storage Workspace',
  newBtn: 'New',
  uploadFiles: 'Upload files',
  uploadFolder: 'Upload folder',
  newFolder: 'New folder',
  remoteUpload: 'Remote URL upload',
  navHome: 'Home',
  navMyDrive: 'My Drive',
  navRecent: 'Recent',
  navStarred: 'Starred',
  navShared: 'Shared links',
  navTrash: 'Trash',
  navStorageOverview: 'Storage',
  storageUsed: 'used',
  ofTotal: 'of',
  searchPlaceholder: 'Search files or folders...',
  signOut: 'Sign out',
  all: 'All',
  folders: 'Folders',
  files: 'Files',
  catImage: 'Images',
  catVideo: 'Videos',
  catAudio: 'Audio',
  catDocument: 'Documents',
  catArchive: 'Archives',
  catCode: 'Code',
  catOther: 'Other',
  sortName: 'Name',
  sortModified: 'Modified',
  sortSize: 'Size',
  sortType: 'Type',
  colName: 'Name',
  colType: 'Type',
  colSize: 'Size',
  colModified: 'Last modified',
  colActions: 'Actions',
  selectedCount: 'selected',
  selectAll: 'Select all',
  deselectAll: 'Deselect all',
  clearSelection: 'Clear',
  star: 'Star',
  unstar: 'Unstar',
  rename: 'Rename',
  move: 'Move',
  share: 'Share',
  download: 'Download',
  preview: 'Preview',
  moveToTrash: 'Move to trash',
  restore: 'Restore',
  deleteForever: 'Delete forever',
  emptyTrash: 'Empty trash',
  info: 'Details',
  dropOverlayTitle: 'Drop files to upload',
  dropOverlaySub: 'Files will be saved into the current folder up to your plan upload limit',
  quickAccess: 'Quick access folders',
  recentFiles: 'Recent files',
  loadSampleFiles: 'Load sample files',
  loadingSamples: 'Loading samples...',
  emptyDriveTitle: 'Your cloud drive is empty',
  emptyDriveDesc: 'Upload your own files or folders, or load sample files to try previews and link sharing immediately.',
  emptyFolderTitle: 'This folder is empty',
  emptyFolderDesc: 'Drag and drop files here or click New to upload.',
  emptyStarredTitle: 'No starred items yet',
  emptyStarredDesc: 'Star important files and folders so you can reach them quickly.',
  emptyTrashTitle: 'Trash is empty',
  emptyTrashDesc: 'Deleted items stay here until you restore or permanently remove them.',
  emptySharedTitle: 'No active share links',
  emptySharedDesc: 'Click Share on any file to create a link with optional passcode and expiration.',
  emptySearchTitle: 'No matching items',
  emptySearchDesc: 'Try a different keyword or reset the category filter.',
  folderNameLabel: 'Folder name',
  folderColorLabel: 'Folder color',
  create: 'Create',
  save: 'Save',
  cancel: 'Cancel',
  close: 'Close',
  confirm: 'Confirm',
  moveHere: 'Move here',
  rootFolder: 'My Drive (Root)',
  remoteUrlLabel: 'Direct file URL',
  remoteUrlPlaceholder: 'https://example.com/photo.jpg',
  remoteNameLabel: 'File name (optional)',
  remoteNamePlaceholder: 'e.g. coastal-photo.jpg',
  remoteUploadSubmit: 'Save to drive',
  remoteUploadHelp: 'Safely fetches public http/https files up to 50 MB directly to your cloud.',
  shareTitle: 'Share file link',
  shareDesc: 'Share this link with anyone. Optionally restrict access with a passcode or expiration.',
  copyLink: 'Copy link',
  copied: 'Copied',
  createShareLink: 'Create share link',
  updateShareLink: 'Update settings',
  revokeLink: 'Revoke link',
  allowDownloadLabel: 'Allow downloads',
  expiryLabel: 'Link expiration',
  expiry24h: '24 hours',
  expiry7d: '7 days',
  expiry30d: '30 days',
  expiryNever: 'Never',
  passwordLabel: 'Access passcode (optional)',
  passwordPlaceholder: 'Enter a passcode',
  removePassword: 'Remove passcode',
  hasPasswordText: 'Passcode protected',
  noPasswordText: 'Public link',
  views: 'Views',
  downloads: 'Downloads',
  active: 'Active',
  revoked: 'Revoked',
  expired: 'Expired',
  never: 'Never',
  storageBreakdownTitle: 'Storage usage & breakdown',
  storageBreakdownDesc: 'Detailed space usage across your active cloud storage quota.',
  usedLabel: 'Used space',
  freeLabel: 'Available space',
  totalQuotaLabel: 'Total quota',
  fileCountLabel: 'Total files',
  folderCountLabel: 'Total folders',
  trashedFilesLabel: 'In trash',
  inspectorTitle: 'Details',
  locationLabel: 'Location',
  mimeLabel: 'MIME type',
  sizeLabel: 'Size',
  createdLabel: 'Created',
  modifiedLabel: 'Modified',
  shareStatusLabel: 'Sharing',
  sharedActive: 'Link active',
  notShared: 'Private',
  transfersTitle: 'Transfers',
  uploading: 'Uploading',
  savingMeta: 'Saving',
  completed: 'Completed',
  failed: 'Failed',
  dismissAll: 'Clear',
  confirmDeleteTitle: 'Delete permanently?',
  confirmDeleteDesc: 'This cannot be undone. The file and any active share links will be permanently removed.',
  confirmEmptyTrashTitle: 'Empty trash?',
  confirmEmptyTrashDesc: 'All files and folders in Trash will be permanently deleted.',
  sharePageTitle: 'Shared file',
  sharedBy: 'Shared by',
  enterPasscode: 'Enter access passcode',
  unlockBtn: 'Unlock file',
  wrongPasscode: 'Incorrect passcode. Please try again.',
  saveToMyDrive: 'Save to my Drive',
  savedToMyDrive: 'Saved to your Drive!',
  goToMyDrive: 'Open Drive',
  downloadDisabled: 'The owner has disabled downloads for this link',
  linkUnavailableTitle: 'Link unavailable',
  linkUnavailableDesc: 'This share link has been revoked or has expired.',
  noPreviewTitle: 'Preview unavailable',
  noPreviewDesc: 'This file format cannot be previewed inline. Download it to view.',
  truncatedNote: 'Showing first 256 KB of this large text file.',
  toastFolderCreated: 'Folder created',
  toastRenamed: 'Renamed successfully',
  toastMoved: 'Moved successfully',
  toastTrashed: 'Moved to trash',
  toastRestored: 'Item restored',
  toastDeleted: 'Permanently deleted',
  toastTrashEmptied: 'Trash emptied',
  toastShareCreated: 'Share link created',
  toastShareUpdated: 'Share settings updated',
  toastShareRevoked: 'Share link revoked',
  toastLinkCopied: 'Link copied to clipboard',
  toastSamplesLoaded: 'Sample files loaded',
  toastRemoteUploaded: 'File saved from URL',
  toastErrorGeneric: 'Something went wrong. Please try again.',
  navSharedWithMe: 'Shared with me',
  emptySharedWithMeTitle: 'Nothing shared with you yet',
  emptySharedWithMeDesc: 'Files shared directly with your email address will appear here.',
  makeCopy: 'Make a copy',
  downloadZip: 'Download ZIP',
  preparingZip: 'Preparing ZIP...',
  folderShareTitle: 'Share folder link',
  folderShareDesc: 'Share every file inside this folder with one link, optional passcode, and expiry.',
  folderSharesHeading: 'Shared folders',
  fileSharesHeading: 'Shared files',
  downloadAllZip: 'Download all as ZIP',
  filesInside: 'files',
  teamAccessTitle: 'Team access (Share by email)',
  inviteEmailPlaceholder: 'Enter collaborator email...',
  roleViewer: 'Viewer',
  roleEditor: 'Editor',
  inviteBtn: 'Add',
  removeAccess: 'Remove',
  noCollaborators: 'No direct collaborators added yet.',
  versionHistoryTitle: 'Version history',
  uploadNewVersion: 'Upload new version',
  restoreVersion: 'Restore',
  noVersions: 'No previous versions saved yet.',
  openFolder: 'Open folder',
  toastCopied: 'Copy created',
  toastVersionUploaded: 'New version uploaded',
  toastVersionRestored: 'Previous version restored',
  toastCollabAdded: 'Collaborator added',
  toastCollabRemoved: 'Access removed',
  toastFolderStarred: 'Star updated',
  toastZipStarted: 'ZIP download started',
  toastChunkFailed: 'Chunk upload failed',
  dropToMoveHint: 'Drop here to move',
  navPricing: 'Pricing',
  navPlans: 'Plans & Pricing',
  grpWorkspace: 'Workspace',
  grpCollaboration: 'Collaboration',
  grpSystem: 'System',
  upgradePlan: 'Upgrade storage',
  managePlan: 'Manage plan',
  currentPlan: 'Current plan',
  monthly: 'Monthly',
  yearly: 'Yearly',
  save20: 'Save 20%',
  perMonth: '/ mo',
  billedYearly: 'Billed yearly (20% off)',
  billedMonthly: 'Billed monthly',
  recommended: 'Popular',
  pricingTitle: 'Simple plans that scale with your files',
  pricingSubtitle: 'Start with 1 GB free storage shared across Cloud Drive and Developer API. Upgrade or downgrade anytime.',
  requestUpgrade: 'Request upgrade',
  cancelRequest: 'Cancel',
  comparePlansTitle: 'Compare plans',
  colFeature: 'Feature',
  colStorageQuota: 'Storage quota',
  colMaxUpload: 'Max single upload',
  colVersions: 'Version history',
  colSharing: 'Sharing',
  colSupport: 'Support',
  paymentMethodLabel: 'Payment method',
  myRequestsTitle: 'Previous upgrade requests',
  statusPending: 'Pending',
  statusApproved: 'Approved',
  statusRejected: 'Rejected',
  toastRequestSent: 'Upgrade request submitted. Quota updates after verification.',
  toastRequestCancelled: 'Upgrade request cancelled',
  toastQuotaExceeded: 'Storage quota reached. Please upgrade your plan to upload more.',
  searchShortcutHint: 'Ctrl+K',
  collapseSidebar: 'Collapse sidebar',
  expandSidebar: 'Expand sidebar',
  billingNote: 'Payoza is configured as the exclusive payment gateway. Storage quotas activate automatically when payment completes.',
  planFreeLabel: '1 GB free starter',
  noRequestsYet: 'No upgrade requests submitted yet.',
  upgradeModalTitle: 'Upgrade with Payoza',
  upgradeModalDesc: 'Complete payment securely via Payoza. Your storage quota activates automatically via webhook.',
  planSelectedLabel: 'Selected plan',
  totalPayableLabel: 'Amount due',
  activePlanTitle: 'Active plan',
  payPayoza: 'Payoza',
  payozaPayBtn: 'Pay with Payoza',
  payozaCreatingCheckout: 'Creating checkout...',
  payozaNotConfiguredNotice: 'Payoza is not configured yet. Enter PAYOZA_BASE_URL and PAYOZA_WEBSITE_ID in Admin Panel → Webhooks & Secrets.',
  payozaWebhookPendingNotice: 'Checkout created! Once you finish paying on Payoza, your storage quota will activate automatically via webhook.',
  payozaOpenCheckout: 'Open Payoza checkout',
  payozaPaymentConfirmed: 'Payoza payment confirmed! Your upgraded storage quota is now active.',
  payozaPaymentFailed: 'Payoza payment failed or was cancelled. Please try again.',
  payozaCheckingStatus: 'Checking payment status...',
  payozaCheckStatusBtn: 'Check status',
  payozaOrderLabel: 'Order ID',
  payozaVerifiedOrdersTitle: 'Payoza Automated Orders',
  payozaNoOrdersYet: 'No Payoza checkout orders yet.',
  payozaOtpInstruction: 'Open your Payoza Dashboard, copy the 1-minute 6-digit OTP for this payment, and paste it below. Verifying immediately debits your Payoza wallet and activates your storage plan.',
  payozaOtpLabel: '6-digit Payoza OTP',
  payozaOtpPlaceholder: 'e.g. 123456',
  payozaVerifyOtpBtn: 'Verify OTP & Pay',
  payozaVerifyingOtp: 'Verifying OTP & settling...',
  payozaOpenOtpDashboard: 'Open Payoza OTP Requests',
  payozaReceiptLabel: 'Receipt',
  payozaTransactionLabel: 'Transaction ID',
  payozaEmailLabel: 'Payoza Account Email (Gmail)',
  payozaEmailPlaceholder: 'your-payoza@gmail.com',
  payozaEmailInvalid: 'Please enter a valid Payoza account email (Gmail).',
  payozaResetTimer: 'Reset',
  accountSuspendedError: 'Your account is currently suspended. Please contact the administrator.',
  navAdmin: 'Admin Panel',
  grpAdmin: 'Admin',
  adminTitle: 'Admin Control Console',
  adminSubtitle: 'Manage Cloudflare R2 storage, Payoza webhooks & secrets, user quotas, moderation, and audit logs.',
  adminTabOverview: 'Overview',
  adminTabPayments: 'Payments',
  adminTabUsers: 'Users & Quotas',
  adminTabFiles: 'Files',
  adminTabSettings: 'Webhooks & Secrets',
  adminTabAudit: 'Audit Log',
  adminLockTitle: 'Admin Security Unlock',
  adminLockDesc: 'This console requires an admin account (role = admin) plus your server ADMIN_PASSCODE.',
  adminPasscodeLabel: 'Admin passcode',
  adminPasscodePlaceholder: 'Enter passcode...',
  adminUnlockBtn: 'Unlock console',
  adminUnlockError: 'Invalid passcode. Please try again.',
  adminApproveBtn: 'Approve',
  adminRejectBtn: 'Reject',
  adminSuspendBtn: 'Suspend',
  adminActivateBtn: 'Activate',
  adminSuspendedTag: 'Suspended',
  adminActiveTag: 'Active',
  adminDeleteUserBtn: 'Delete',
  adminDeleteUserConfirm: 'Permanently delete this user account, files and data',
  adminUserDeleted: 'User deleted.',
  adminSaveSettings: 'Save Environment Settings',
  adminSettingsSaved: 'Payoza environment settings saved securely.',
  adminSetupStatusTitle: 'Server Integration Status',
  adminConfigured: 'Configured',
  adminNotConfigured: 'Not set',
  adminR2Label: 'Cloudflare R2 Storage',
  adminPasscodeStatusLabel: '2nd-Factor Admin Passcode',
  adminPayozaLabel: 'Payoza API Gateway',
  adminPayozaWebhookLabel: 'Payoza Webhook Secret',
  adminTotalUsers: 'Total users',
  adminTotalStorage: 'Total storage used',
  adminPendingRequests: 'Pending requests',
  adminTotalFiles: 'Total files',
  adminActiveShares: 'Active shares',
  adminStorageBackend: 'Active storage',
  adminNoPendingRequests: 'No upgrade requests in this filter.',
  adminNoUsers: 'No users found.',
  adminNoFiles: 'No files found.',
  adminNoAudit: 'No audit events recorded yet.',
  adminDeleteFileConfirm: 'Permanently delete this file from storage/R2?',
  adminSearchUsers: 'Search by email or name...',
  adminSearchFiles: 'Search by file name or owner ID...',
  adminFilterAll: 'All',
  adminActionNotePlaceholder: 'Admin note (optional)',
  adminQuotaUpdated: 'User quota updated.',
  adminStatusUpdated: 'User status updated.',
  adminRequestApproved: 'Request approved and storage quota upgraded!',
  adminRequestRejected: 'Request rejected.',
  adminFileDeleted: 'File permanently deleted.',
  adminInstructionsEnLabel: 'Payment instructions',
  adminLockSession: 'Lock console',
  adminSyncProfileBtn: 'Sync to profile',
  adminSyncedToProfile: 'Quota synced to user Firestore profile.',
  navDeveloperApi: 'Developer API',
  devTitle: 'External Storage API Console',
  devSubtitle: 'Connect external websites or apps to upload, store, stream, and manage images, videos, audio, documents, and code on your TeraDrive Object Storage.',
  devBaseUrlLabel: 'API Base URL',
  devBackendLabel: 'Storage Engine',
  devApiQuotaLabel: 'Account Storage Quota',
  devApiFilesCountLabel: 'API Uploaded Files',
  devCreateKeyTitle: 'Create New API Key',
  devKeyNameLabel: 'Website / Project Name',
  devKeyNamePlaceholder: 'e.g. My E-Commerce Site',
  devAllowedOriginsLabel: 'Allowed Origins (Optional)',
  devAllowedOriginsPlaceholder: 'https://mywebsite.com, https://app.example.com',
  devAllowedOriginsHint: 'Add your site origin for direct browser uploads, or leave empty for server-side integrations.',
  devScopesLabel: 'Permissions (Scopes)',
  devScopeUpload: 'Upload (upload)',
  devScopeRead: 'Read & Stream (read)',
  devScopeDelete: 'Delete (delete)',
  devCreateKeyBtn: 'Generate API Key',
  devCreatingKey: 'Generating...',
  devNewKeyWarningTitle: 'Copy your new secret API Key now',
  devNewKeyWarningDesc: 'For your security, the full raw key will not be shown again. Store it in your external website environment variables.',
  devKeysTitle: 'Your API Keys',
  devNoKeysYet: 'No API keys created yet. Generate one above to start integrating.',
  devKeyPrefixLabel: 'Key Prefix',
  devKeyUsageLabel: 'Requests / Uploaded',
  devKeyDisable: 'Disable',
  devKeyEnable: 'Enable',
  devKeyDelete: 'Delete',
  devKeyDeleted: 'API key deleted.',
  devKeyCreated: 'New API key generated!',
  devKeyUpdated: 'API key status updated.',
  devSnippetsTitle: 'Integration Code Snippets',
  devSnippetsDesc: 'Drop these snippets into any external backend or frontend to upload, list, stream, or delete media via your TeraDrive storage.',
  devFilesTitle: 'Files Uploaded via API',
  devNoFilesYet: 'No files uploaded through the external API yet.',
  devCopyCdnUrl: 'Public CDN URL',
  devCopyStreamUrl: 'Stream URL',
  devPublicBadge: 'Public CDN',
  devPrivateBadge: 'Private Token',
  devFileDeleted: 'API file deleted.',
  devTestUploadTitle: 'Live API Endpoint Tester',
  devTestUploadDesc: 'Paste your generated API key to test uploading any media file directly through POST /api/v1/upload.',
  devTestSelectKey: 'Paste API Key (td_live_...)',
  devTestUploadBtn: 'Test Upload via API',
};

export function getTranslations(_lang?: Language): Translations {
  return en;
}

export function getCategoryLabel(cat: FileCategory, t: Translations): string {
  switch (cat) {
    case 'image':
      return t.catImage;
    case 'video':
      return t.catVideo;
    case 'audio':
      return t.catAudio;
    case 'document':
      return t.catDocument;
    case 'archive':
      return t.catArchive;
    case 'code':
      return t.catCode;
    default:
      return t.catOther;
  }
}
