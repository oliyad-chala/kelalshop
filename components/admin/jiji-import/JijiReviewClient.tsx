'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Save,
  Plus,
  Trash2,
  Upload,
  ShieldAlert,
  Star,
  User as UserIcon,
  MapPin,
  Link as LinkIcon,
  Phone,
} from 'lucide-react'
import {
  approveAndImportJijiListing,
  rejectJijiImport,
  saveJijiImportDraft,
} from '@/lib/actions/jiji-import'
import type { ExternalImportRecord } from '@/lib/jiji/types'

interface JijiReviewClientProps {
  record: ExternalImportRecord
  categories: Array<{ id: string; name: string; slug: string }>
  sellerOptions: Array<{ id: string; label: string; phone?: string | null }>
}

interface AttributePair {
  key: string
  value: string
}

function toAdminImageProxyUrl(url: string): string {
  if (url.startsWith('https://') && url.toLowerCase().includes('jijistatic.com')) {
    return `/api/admin/jiji/image?url=${encodeURIComponent(url)}`
  }
  return url
}

export function JijiReviewClient({
  record,
  categories,
  sellerOptions,
}: JijiReviewClientProps) {
  const router = useRouter()
  const isAlreadyApproved =
    record.review_status === 'approved' || Boolean(record.approved_product_id)

  const [title, setTitle] = useState(record.title || '')
  const [description, setDescription] = useState(record.description || '')
  const [price, setPrice] = useState(String(record.price ?? 0))
  const [isPriceOnCall, setIsPriceOnCall] = useState(
    record.attributes?.price_type === 'on_call'
  )
  const [stock, setStock] = useState('1')
  const [mappedCategoryId, setMappedCategoryId] = useState(record.mapped_category_id || '')
  const [subcategoryName, setSubcategoryName] = useState(record.jiji_category_name || '')
  const [location, setLocation] = useState(record.location || '')
  const [condition, setCondition] = useState(record.condition || '')
  const [assignedShopperId, setAssignedShopperId] = useState(
    record.assigned_shopper_id || '__external__'
  )
  const [externalSellerName, setExternalSellerName] = useState(record.seller_name || '')
  const [sellerPhone, setSellerPhone] = useState(record.seller_phone || '')
  const isExternalAssignment = assignedShopperId === '__external__'
  const [reviewNotes, setReviewNotes] = useState(record.review_notes || '')

  // Dynamic attributes list (excluding condition/subcategory/price_type/contact_phone managed above)
  const [attrPairs, setAttrPairs] = useState<AttributePair[]>(() => {
    const entries = Object.entries(record.attributes || {}).filter(
      ([k]) =>
        !['condition', 'subcategory', 'price_type', 'contact_phone'].includes(k.toLowerCase())
    )
    return entries.map(([key, value]) => ({ key, value: String(value ?? '') }))
  })

  // Image URLs & uploaded authorized files
  const [imageUrls, setImageUrls] = useState<string[]>(
    Array.isArray(record.image_urls) ? record.image_urls : []
  )
  const [newImageUrl, setNewImageUrl] = useState('')
  const [uploadedFiles, setUploadedFiles] = useState<File[]>([])
  const [uploadedPreviews, setUploadedPreviews] = useState<string[]>([])
  const [confirmExternalImageRights, setConfirmExternalImageRights] = useState(false)

  // UI state & modals
  const [busyAction, setBusyAction] = useState<'draft' | 'approve' | 'reject' | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [confirmModal, setConfirmModal] = useState<'approve' | 'reject' | null>(null)
  const [rejectReason, setRejectReason] = useState(record.review_notes || '')

  const buildAttributesObject = () => {
    const obj: Record<string, string> = {}
    for (const pair of attrPairs) {
      const k = pair.key.trim()
      const v = pair.value.trim()
      if (k && v) obj[k] = v
    }
    return obj
  }

  const handleAddAttribute = () => {
    setAttrPairs((prev) => [...prev, { key: '', value: '' }])
  }

  const handleUpdateAttribute = (index: number, field: 'key' | 'value', val: string) => {
    setAttrPairs((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: val } : item))
    )
  }

  const handleRemoveAttribute = (index: number) => {
    setAttrPairs((prev) => prev.filter((_, idx) => idx !== index))
  }

  const handleRemoveImageUrl = (idx: number) => {
    setImageUrls((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleAddImageUrl = () => {
    const trimmed = newImageUrl.trim()
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      setFeedback({ type: 'error', text: 'Image URL must start with http:// or https://' })
      return
    }
    if (!imageUrls.includes(trimmed)) {
      setImageUrls((prev) => [...prev, trimmed])
    }
    setNewImageUrl('')
  }

  const handleFileUploadSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, 5)
    if (files.length === 0) return
    setUploadedFiles(files)
    setUploadedPreviews(files.map((f) => URL.createObjectURL(f)))
  }

  const handleSaveDraft = async () => {
    setBusyAction('draft')
    setFeedback(null)
    try {
      const attrs = buildAttributesObject()
      if (isPriceOnCall) attrs['price_type'] = 'on_call'

      await saveJijiImportDraft({
        importId: record.id,
        title,
        description,
        price: isPriceOnCall ? 0 : Number(price || 0),
        mappedCategoryId: mappedCategoryId || null,
        subcategoryName: subcategoryName || null,
        location: location || null,
        condition: condition || null,
        attributes: attrs,
        imageUrls,
        assignmentMode: isExternalAssignment ? 'external' : 'kelalshop_seller',
        assignedShopperId: isExternalAssignment ? null : assignedShopperId || null,
        sellerName: isExternalAssignment ? externalSellerName || null : null,
        sellerPhone: sellerPhone || null,
        reviewNotes: reviewNotes || null,
      })

      setFeedback({
        type: 'success',
        text: 'Saved changes as draft. This listing is NOT published publicly yet.',
      })
      router.refresh()
    } catch (err: unknown) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save draft.' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleRejectConfirm = async () => {
    setBusyAction('reject')
    setFeedback(null)
    try {
      await rejectJijiImport(record.id, rejectReason)
      setConfirmModal(null)
      setFeedback({ type: 'success', text: 'Listing rejected and excluded from catalog.' })
      router.refresh()
    } catch (err: unknown) {
      setConfirmModal(null)
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Failed to reject listing.' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleApproveConfirm = async () => {
    setBusyAction('approve')
    setFeedback(null)
    try {
      const fd = new FormData()
      fd.set('import_id', record.id)
      fd.set('title', title)
      fd.set('description', description)
      fd.set('price', isPriceOnCall ? '0' : String(price || 0))
      fd.set('is_price_on_call', String(isPriceOnCall))
      fd.set('stock', stock || '1')
      fd.set('mapped_category_id', mappedCategoryId)
      fd.set('subcategory_name', subcategoryName)
      fd.set('location', location)
      fd.set('condition', condition)
      fd.set('assignment_mode', isExternalAssignment ? 'external' : 'kelalshop_seller')
      fd.set('assigned_shopper_id', isExternalAssignment ? '' : assignedShopperId)
      fd.set('seller_name', isExternalAssignment ? externalSellerName : '')
      fd.set('seller_phone', sellerPhone)
      fd.set('review_notes', reviewNotes)
      fd.set('attributes_json', JSON.stringify(buildAttributesObject()))
      fd.set('image_urls_json', JSON.stringify(imageUrls))
      fd.set('confirm_external_image_rights', String(confirmExternalImageRights))

      for (const file of uploadedFiles) {
        fd.append('uploaded_images', file)
      }

      const result = await approveAndImportJijiListing(fd)
      setConfirmModal(null)

      if (result?.error) {
        setFeedback({ type: 'error', text: result.error })
        return
      }

      setFeedback({
        type: 'success',
        text: 'Product approved and published to KelalShop!',
      })
      router.refresh()
    } catch (err: unknown) {
      setConfirmModal(null)
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Approval failed.' })
    } finally {
      setBusyAction(null)
    }
  }

  const statusBadgeClass =
    record.review_status === 'approved'
      ? 'badge-verified'
      : record.review_status === 'rejected'
        ? 'badge-danger'
        : record.review_status === 'draft'
          ? 'badge-open'
          : 'badge-pending'

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="page-header">
        <div className="space-y-1">
          <Link
            href="/admin/jiji-import"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#5f63f2]"
          >
            <ArrowLeft size={14} />
            Return to Import List
          </Link>
          <h1 className="section-title">Review Jiji Listing</h1>
          <p className="section-subtitle">
            Source ID: <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">#{record.external_id}</code> · Feed:{' '}
            <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">{record.feed_slug}</code>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`admin-badge ${statusBadgeClass} capitalize`}>
            {record.review_status.replace('_', ' ')}
          </span>
          <a
            href={record.external_url}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
          >
            <ExternalLink size={14} />
            View Original on Jiji
          </a>
        </div>
      </div>

      {/* Already Approved Banner */}
      {isAlreadyApproved && record.approved_product_id && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-emerald-900">
          <div>
            <p className="font-bold">This listing has been approved and published on KelalShop.</p>
            <p className="text-xs text-emerald-700 mt-0.5">
              Duplicate import protection is active for Jiji listing #{record.external_id}.
            </p>
          </div>
          <div className="flex gap-2">
            <Link
              href={`/products/${record.approved_product_id}`}
              target="_blank"
              className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
            >
              View Live Product
            </Link>
            <Link
              href={`/admin/products/${record.approved_product_id}/edit`}
              className="px-3.5 py-2 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-xs font-bold hover:bg-emerald-100"
            >
              Edit in Products
            </Link>
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl border p-4 text-sm font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Columns: Editable Product Form */}
        <div className="lg:col-span-2 space-y-6">
          {/* Core Info Card */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm space-y-4">
            <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-3">
              Product Details (Editable)
            </h2>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Product Title <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={title}
                disabled={isAlreadyApproved}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Price + Price on Call */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-700">Price (ETB)</label>
                  <button
                    type="button"
                    disabled={isAlreadyApproved}
                    onClick={() => setIsPriceOnCall((v) => !v)}
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-md inline-flex items-center gap-1 border transition-colors ${
                      isPriceOnCall
                        ? 'bg-amber-500 text-white border-amber-500'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    <Phone size={11} />
                    Price on Call
                  </button>
                </div>
                {isPriceOnCall ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                    Price on Call enabled (saves ETB 0 with on-call badge)
                  </div>
                ) : (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={price}
                    disabled={isAlreadyApproved}
                    onChange={(e) => setPrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Stock Quantity</label>
                <input
                  type="number"
                  min="0"
                  value={stock}
                  disabled={isAlreadyApproved}
                  onChange={(e) => setStock(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  KelalShop Category <span className="text-rose-500">*</span>
                </label>
                <select
                  value={mappedCategoryId}
                  disabled={isAlreadyApproved}
                  onChange={(e) => setMappedCategoryId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 bg-white focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
                >
                  <option value="">Select KelalShop category...</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Subcategory
                </label>
                <input
                  type="text"
                  value={subcategoryName}
                  disabled={isAlreadyApproved}
                  onChange={(e) => setSubcategoryName(e.target.value)}
                  placeholder="e.g. Watches, Laptops & Computers, Sneakers"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Location</label>
                <div className="relative">
                  <MapPin
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={location}
                    disabled={isAlreadyApproved}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Addis Ababa • Bole"
                    className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Condition</label>
                <input
                  type="text"
                  value={condition}
                  disabled={isAlreadyApproved}
                  onChange={(e) => setCondition(e.target.value)}
                  placeholder="e.g. Brand New, Used (optional)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Full Description
              </label>
              <textarea
                rows={5}
                value={description}
                disabled={isAlreadyApproved}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 disabled:bg-slate-50"
              />
            </div>
          </div>

          {/* Dynamic Attributes Card */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Product Attributes</h2>
                <p className="text-xs text-slate-500">
                  Size, Gender, Color, Brand, Model, Processor, etc.
                </p>
              </div>
              {!isAlreadyApproved && (
                <button
                  type="button"
                  onClick={handleAddAttribute}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                >
                  <Plus size={14} />
                  Add Attribute
                </button>
              )}
            </div>

            {attrPairs.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No extra attributes on this listing.</p>
            ) : (
              <div className="space-y-2.5">
                {attrPairs.map((pair, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={pair.key}
                      disabled={isAlreadyApproved}
                      onChange={(e) => handleUpdateAttribute(idx, 'key', e.target.value)}
                      placeholder="Attribute (e.g. Size)"
                      className="w-2/5 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 disabled:bg-slate-50"
                    />
                    <input
                      type="text"
                      value={pair.value}
                      disabled={isAlreadyApproved}
                      onChange={(e) => handleUpdateAttribute(idx, 'value', e.target.value)}
                      placeholder="Value (e.g. 42)"
                      className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 disabled:bg-slate-50"
                    />
                    {!isAlreadyApproved && (
                      <button
                        type="button"
                        onClick={() => handleRemoveAttribute(idx)}
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Images & Legal Rights Review Card */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">Product Images Review</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Inspect reference image URLs from Jiji. Do not republish third-party images without permission.
              </p>
            </div>

            {/* Option A: Upload Authorized Photos */}
            {!isAlreadyApproved && (
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-indigo-950">
                      Option 1 (Recommended): Upload Authorized KelalShop Photos
                    </p>
                    <p className="text-[11px] text-indigo-700">
                      Uploaded photos are watermarked and stored securely in KelalShop Storage.
                    </p>
                  </div>
                  <label
                    style={{ backgroundColor: '#5f63f2', color: '#ffffff' }}
                    className="admin-btn admin-btn-primary px-3.5 py-2 rounded-lg bg-[#5f63f2] hover:bg-[#4a4eb8] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Upload size={14} />
                    Upload Photos (Max 5)
                    <input
                      type="file"
                      multiple
                      accept="image/*"
                      onChange={handleFileUploadSelect}
                      className="hidden"
                    />
                  </label>
                </div>

                {uploadedPreviews.length > 0 && (
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    {uploadedPreviews.map((src, i) => (
                      <div key={i} className="relative w-20 h-20 rounded-lg overflow-hidden border border-indigo-200 bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={src} alt={`Upload ${i + 1}`} className="w-full h-full object-contain" />
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setUploadedFiles([])
                        setUploadedPreviews([])
                      }}
                      className="text-xs font-semibold text-rose-600 self-center ml-2"
                    >
                      Clear Uploads
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Option B: Reference Image URLs from Jiji */}
            <div className="space-y-3">
              <div className="text-xs font-bold text-slate-700">
                Source / Reference Image URLs ({imageUrls.length})
              </div>

              {imageUrls.length === 0 ? (
                <p className="text-xs text-slate-400 italic">No external image URLs attached.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {imageUrls.map((url, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 bg-slate-50"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={toAdminImageProxyUrl(url)}
                        alt={`Reference ${idx + 1}`}
                        style={{ width: '64px', height: '64px' }}
                        className="w-16 h-16 rounded-lg object-contain bg-white border border-slate-200 shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-mono text-[#5f63f2] hover:underline break-all line-clamp-2 flex items-start gap-1"
                        >
                          <LinkIcon size={11} className="shrink-0 mt-0.5" />
                          {url}
                        </a>
                      </div>
                      {!isAlreadyApproved && (
                        <button
                          type="button"
                          onClick={() => handleRemoveImageUrl(idx)}
                          title="Remove this URL"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {!isAlreadyApproved && (
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={newImageUrl}
                    onChange={(e) => setNewImageUrl(e.target.value)}
                    placeholder="Add authorized image URL (https://...)"
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={handleAddImageUrl}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
                  >
                    Add URL
                  </button>
                </div>
              )}

              {/* Permission checkbox required if approving with external URLs and no uploaded files */}
              {!isAlreadyApproved && imageUrls.length > 0 && uploadedFiles.length === 0 && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-200 bg-amber-50/70 text-xs text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmExternalImageRights}
                    onChange={(e) => setConfirmExternalImageRights(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400 text-[#5f63f2]"
                  />
                  <span>
                    <strong>Image Rights Confirmation:</strong> I confirm we have permission to
                    republish these external image URLs (or I will upload our own authorized photos above).
                  </span>
                </label>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Seller Info, Assignment & Actions */}
        <div className="space-y-6">
          {/* Source Seller & Metadata Card */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm space-y-3">
            <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
              Jiji Source Metadata
            </h2>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Original Listing ID</span>
                <span className="font-mono font-semibold text-slate-800">{record.external_id}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Source Feed</span>
                <span className="font-semibold text-slate-800">{record.feed_slug}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Jiji Subcategory</span>
                <span className="font-semibold text-slate-800">
                  {record.jiji_category_name || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Imported to Queue</span>
                <span className="text-slate-700">
                  {new Date(record.imported_at).toLocaleString()}
                </span>
              </div>
              {record.reviewed_at && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Last Reviewed</span>
                  <span className="text-slate-700">
                    {new Date(record.reviewed_at).toLocaleString()}
                  </span>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Source Seller Info
              </div>
              {record.seller_name || record.seller_rating !== null || record.external_user_id ? (
                <div className="flex items-center gap-3 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                  <div
                    className="w-9 h-9 rounded-full bg-slate-200 flex items-center justify-center text-slate-500 shrink-0 overflow-hidden"
                    style={{ width: '36px', height: '36px' }}
                  >
                    {record.seller_avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={toAdminImageProxyUrl(record.seller_avatar_url)}
                        alt={record.seller_name || 'Seller'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <UserIcon size={16} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-800 truncate">
                      {record.seller_name || `Jiji User #${record.external_user_id || 'Unknown'}`}
                    </div>
                    {record.seller_rating !== null && (
                      <div className="text-[11px] text-amber-600 font-bold flex items-center gap-1 mt-0.5">
                        <Star size={11} className="fill-amber-400 text-amber-400" />
                        {record.seller_rating}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic">
                  Seller profile not provided by source feed.
                </p>
              )}
            </div>
          </div>

          {/* KelalShop Seller Assignment & Notes */}
          <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
              KelalShop Publishing Target
            </h2>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Assign to KelalShop Seller / Storefront
              </label>
              <select
                value={assignedShopperId}
                disabled={isAlreadyApproved}
                onChange={(e) => {
                  const nextId = e.target.value
                  setAssignedShopperId(nextId)
                  if (nextId !== '__external__' && !sellerPhone.trim()) {
                    const nextPhone = sellerOptions.find((o) => o.id === nextId)?.phone || ''
                    if (nextPhone) setSellerPhone(nextPhone)
                  }
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800 bg-white disabled:bg-slate-50"
              >
                <option value="__external__">Other / External Seller (Not Me)</option>
                {sellerOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {isExternalAssignment && (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Person or Shop Name (Who Sells This Product) <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <UserIcon
                    size={13}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={externalSellerName}
                    disabled={isAlreadyApproved}
                    onChange={(e) => setExternalSellerName(e.target.value)}
                    placeholder="Write person or shop name (e.g. Yonathan, Abebe Shop)"
                    className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-2 text-xs text-slate-800 bg-white disabled:bg-slate-50"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Shown on the product page instead of KelalShop.
                </p>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-bold text-slate-700">
                  Seller / Contact Phone
                </label>
                {!isAlreadyApproved &&
                  !isExternalAssignment &&
                  sellerOptions.find((o) => o.id === assignedShopperId)?.phone && (
                    <button
                      type="button"
                      onClick={() =>
                        setSellerPhone(
                          sellerOptions.find((o) => o.id === assignedShopperId)?.phone || ''
                        )
                      }
                      className="text-[11px] font-semibold text-[#5f63f2] hover:underline"
                    >
                      Use seller account phone
                    </button>
                  )}
              </div>
              <div className="relative">
                <Phone
                  size={13}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  type="tel"
                  value={sellerPhone}
                  disabled={isAlreadyApproved}
                  onChange={(e) => setSellerPhone(e.target.value)}
                  placeholder="Enter seller phone number..."
                  className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-2 text-xs text-slate-800 bg-white disabled:bg-slate-50"
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>Hidden on storefront until buyer signs up and clicks Show Contact.</span>
                <a
                  href={record.external_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#5f63f2] hover:underline shrink-0"
                >
                  <ExternalLink size={11} />
                  Check on Jiji
                </a>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Internal Review Notes
              </label>
              <textarea
                rows={3}
                value={reviewNotes}
                disabled={isAlreadyApproved}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="Optional admin notes..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800 disabled:bg-slate-50"
              />
            </div>
          </div>

          {/* Review Action Buttons */}
          {!isAlreadyApproved && (
            <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
                Review Decision
              </h2>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setConfirmModal('approve')}
                style={{ backgroundColor: '#20c997', color: '#ffffff' }}
                className="w-full py-2.5 px-4 rounded-xl bg-[#20c997] hover:bg-[#19b385] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-50"
              >
                <CheckCircle2 size={17} />
                Approve & Import to KelalShop
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleSaveDraft}
                style={{ backgroundColor: '#5f63f2', color: '#ffffff' }}
                className="w-full py-2.5 px-4 rounded-xl bg-[#5f63f2] hover:bg-[#4a4eb8] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-colors disabled:opacity-50"
              >
                <Save size={16} />
                {busyAction === 'draft' ? 'Saving Draft...' : 'Save as Draft'}
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setConfirmModal('reject')}
                className="w-full py-2.5 px-4 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-sm font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <XCircle size={16} />
                Reject Listing
              </button>

              <Link
                href="/admin/jiji-import"
                className="w-full py-2 px-4 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <ArrowLeft size={14} />
                Return to Import List
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modals */}
      {confirmModal === 'approve' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Approve & Publish Product?</h3>
            <p className="text-sm text-slate-600">
              This will publish <strong>{title}</strong> into the live KelalShop catalog (
              {isPriceOnCall ? 'Price on Call' : `ETB ${Number(price || 0).toLocaleString()}`}).
            </p>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
              <div>
                <strong>Images:</strong>{' '}
                {uploadedFiles.length > 0
                  ? `${uploadedFiles.length} uploaded photo(s) (watermarked to Supabase)`
                  : confirmExternalImageRights && imageUrls.length > 0
                    ? `${imageUrls.length} confirmed external URL(s)`
                    : imageUrls.length > 0
                      ? 'Pending external image confirmation!'
                      : 'No images attached'}
              </div>
              <div>
                <strong>Original Source:</strong> Jiji #{record.external_id}
              </div>
            </div>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={busyAction === 'approve'}
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'approve'}
                onClick={handleApproveConfirm}
                style={{ backgroundColor: '#20c997', color: '#ffffff' }}
                className="px-4 py-2 rounded-lg bg-[#20c997] hover:bg-[#19b385] text-white text-sm font-bold disabled:opacity-50"
              >
                {busyAction === 'approve' ? 'Publishing...' : 'Confirm & Publish'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmModal === 'reject' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-2 text-rose-600">
              <ShieldAlert size={20} />
              <h3 className="text-lg font-bold text-slate-900">Reject Jiji Listing?</h3>
            </div>
            <p className="text-sm text-slate-600">
              Rejected listings remain recorded to prevent re-importing duplicates and will never
              appear on KelalShop.
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Optional rejection reason..."
              className="w-full rounded-lg border border-slate-200 p-2.5 text-sm text-slate-800"
            />
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                disabled={busyAction === 'reject'}
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'reject'}
                onClick={handleRejectConfirm}
                style={{ backgroundColor: '#e11d48', color: '#ffffff' }}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold disabled:opacity-50"
              >
                {busyAction === 'reject' ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
