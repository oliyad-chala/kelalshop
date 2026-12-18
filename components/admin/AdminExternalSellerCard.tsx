'use client'

import { useActionState } from 'react'
import { Phone, Store, Save } from 'lucide-react'
import type { ActionState } from '@/types/app.types'

interface AdminExternalSellerCardProps {
  initialSellerName: string | null
  initialContactPhone: string | null
  action: (prevState: ActionState, formData: FormData) => Promise<ActionState>
}

const initialState: ActionState = { error: '', success: '' }

export function AdminExternalSellerCard({
  initialSellerName,
  initialContactPhone,
  action,
}: AdminExternalSellerCardProps) {
  const [state, formAction, pending] = useActionState(action, initialState)

  return (
    <div className="bg-white rounded-xl shadow-sm border-2 border-indigo-200 p-5 mt-6">
      <div className="mb-4 pb-3 border-b border-slate-100">
        <h2 className="text-base font-bold text-slate-900">
          Person / Shop Name &amp; Contact Phone
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Set who sells this product (instead of KelalShop) and their phone number (hidden from buyers until sign-up).
        </p>
      </div>

      {state?.error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
          {state.error}
        </div>
      )}
      {state?.success && (
        <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
          {state.success}
        </div>
      )}

      <form action={formAction} className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
        <div>
          <label
            htmlFor="admin_external_seller_name"
            className="block text-xs font-bold text-slate-700 mb-1.5"
          >
            Person or Shop Name (Sold By)
          </label>
          <div className="relative">
            <Store
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              id="admin_external_seller_name"
              name="external_seller_name"
              type="text"
              defaultValue={initialSellerName || ''}
              placeholder="Write person or shop name (e.g. Abebe Shop)"
              className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 focus:border-[#5f63f2]"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="admin_contact_phone"
            className="block text-xs font-bold text-slate-700 mb-1.5"
          >
            Seller Phone Number
          </label>
          <div className="relative">
            <Phone
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              id="admin_contact_phone"
              name="contact_phone"
              type="tel"
              defaultValue={initialContactPhone || ''}
              placeholder="Enter phone number (e.g. 0911234567)"
              className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 focus:border-[#5f63f2]"
            />
          </div>
        </div>

        <div className="sm:col-span-2 flex justify-end">
          <button
            type="submit"
            disabled={pending}
            style={{ backgroundColor: '#5f63f2', color: '#ffffff' }}
            className="admin-btn admin-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold shadow-sm disabled:opacity-50"
          >
            <Save size={14} />
            {pending ? 'Saving...' : 'Save Seller & Phone'}
          </button>
        </div>
      </form>
    </div>
  )
}
