import { generateKeyPairSync } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from './mocks/node.js'
import { makeVoucher, makeVoucherPos } from './mocks/fixtures.js'
import {
  listVouchers,
  getVoucher,
  uploadVoucherFile,
  uploadVoucherFileFromUrl,
  uploadVoucherFileFromGmail,
  createVoucher,
  createVoucherWithAttachments,
  updateVoucher,
  deleteVoucher,
  bookVoucherPayment,
  enshrineVoucher,
  listVoucherPositions,
  getVoucherPosition,
  createVoucherPosition,
  updateVoucherPosition,
  deleteVoucherPosition,
  formatVoucher,
  formatVouchersList,
  formatVoucherResult,
  formatVoucherDeleteResult,
  formatVoucherPaymentResult,
  formatEnshrineResult,
  formatUploadResult,
  formatVoucherWithAttachmentsResult,
  formatVoucherPosition,
  formatVoucherPositionsList,
  formatVoucherPositionResult,
  formatVoucherPositionDeleteResult,
} from '../tools/vouchers.js'

const BASE = 'https://my.sevdesk.de/api/v1'
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n')

const baseVoucherParams = {
  voucherDate: '2024-01-15',
  creditDebit: 'D',
  positions: [{ sum: 100, taxRate: 19, accountingTypeId: 50 }],
}

async function withEnv<T>(
  env: Record<string, string | undefined>,
  run: () => Promise<T>
): Promise<T> {
  const previous: Record<string, string | undefined> = {}
  for (const key of Object.keys(env)) {
    previous[key] = process.env[key]
    if (env[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = env[key]
    }
  }

  try {
    return await run()
  } finally {
    for (const key of Object.keys(env)) {
      if (previous[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = previous[key]
      }
    }
  }
}

describe('listVouchers', () => {
  it('lists vouchers with default params', async () => {
    let url = ''
    server.use(
      http.get(`${BASE}/Voucher`, ({ request }) => {
        url = request.url
        return HttpResponse.json({ objects: [makeVoucher()] })
      })
    )
    const result = await listVouchers({})
    expect(result).toHaveLength(1)
    expect(url).toContain('limit=100')
  })

  it('filters by creditDebit C (credit)', async () => {
    let url = ''
    server.use(
      http.get(`${BASE}/Voucher`, ({ request }) => {
        url = request.url
        return HttpResponse.json({ objects: [] })
      })
    )
    await listVouchers({ creditDebit: 'C' })
    expect(url).toContain('creditDebit=C')
  })

  it('filters by creditDebit D (debit)', async () => {
    let url = ''
    server.use(
      http.get(`${BASE}/Voucher`, ({ request }) => {
        url = request.url
        return HttpResponse.json({ objects: [] })
      })
    )
    await listVouchers({ creditDebit: 'D' })
    expect(url).toContain('creditDebit=D')
  })

  it('filters by status', async () => {
    let url = ''
    server.use(
      http.get(`${BASE}/Voucher`, ({ request }) => {
        url = request.url
        return HttpResponse.json({ objects: [] })
      })
    )
    await listVouchers({ status: '100', startDate: '2024-01-01', endDate: '2024-12-31' })
    expect(url).toContain('status=100')
  })

  it('filters by supplierId with bracketed params', async () => {
    let url = ''
    server.use(
      http.get(`${BASE}/Voucher`, ({ request }) => {
        url = request.url
        return HttpResponse.json({ objects: [] })
      })
    )
    await listVouchers({ supplierId: '5' })
    expect(url).toContain('supplier%5Bid%5D=5')
    expect(url).toContain('supplier%5BobjectName%5D=Contact')
  })
})

describe('getVoucher', () => {
  it('returns a single voucher', async () => {
    server.use(
      http.get(`${BASE}/Voucher/20`, () =>
        HttpResponse.json({ objects: makeVoucher({ id: '20' }) })
      )
    )
    const result = await getVoucher({ id: '20' })
    expect(result.id).toBe('20')
  })
})

describe('uploadVoucherFile', () => {
  it('uploads file and returns filename', async () => {
    server.use(
      http.post(`${BASE}/Voucher/Factory/uploadTempFile`, () =>
        HttpResponse.json({
          objects: { filename: 'receipt.pdf', pages: 2, mimeType: 'application/pdf', originMimeType: 'image/jpeg' },
        })
      )
    )
    const result = await uploadVoucherFile({
      fileContent: PDF_BYTES.toString('base64'),
      fileName: 'receipt.pdf',
    })
    expect(result.filename).toBe('receipt.pdf')
    expect(result.pages).toBe(2)
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('rejects unsupported attachment bytes', async () => {
    await expect(uploadVoucherFile({
      fileContent: Buffer.from('plain text').toString('base64'),
      fileName: 'receipt.pdf',
    })).rejects.toThrow(/UNSUPPORTED_MIME/)
  })
})

describe('uploadVoucherFileFromUrl', () => {
  it('fetches a PDF from an HTTPS URL and uploads it', async () => {
    server.use(
      http.get('https://example.com/invoice.pdf', () =>
        new HttpResponse(PDF_BYTES, {
          headers: {
            'content-type': 'application/pdf',
            'content-length': String(PDF_BYTES.length),
          },
        })
      ),
      http.post(`${BASE}/Voucher/Factory/uploadTempFile`, () =>
        HttpResponse.json({ objects: { filename: 'invoice.pdf', pages: 1, mimeType: 'application/pdf' } })
      )
    )

    const result = await uploadVoucherFileFromUrl({
      sourceUrl: 'https://example.com/invoice.pdf',
      expectedMimeType: 'application/pdf',
      expectedSize: PDF_BYTES.length,
    })

    expect(result.filename).toBe('invoice.pdf')
    expect(result.originalFileName).toBe('invoice.pdf')
    expect(result.size).toBe(PDF_BYTES.length)
  })

  it('rejects non-HTTPS URLs', async () => {
    await expect(uploadVoucherFileFromUrl({
      sourceUrl: 'http://example.com/invoice.pdf',
    })).rejects.toThrow(/URL_FETCH_FAILED/)
  })

  it('blocks loopback URLs', async () => {
    await expect(uploadVoucherFileFromUrl({
      sourceUrl: 'https://127.0.0.1/invoice.pdf',
    })).rejects.toThrow(/URL_FETCH_FAILED/)
  })
})

describe('uploadVoucherFileFromGmail', () => {
  it('fetches a Gmail attachment with Workspace delegation and uploads it', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()

    await withEnv({
      GOOGLE_WORKSPACE_SUBJECT: 'admin@andreas-scharf.at',
      GOOGLE_SERVICE_ACCOUNT_KEY_JSON: JSON.stringify({
        client_email: 'svc@example.iam.gserviceaccount.com',
        private_key: privateKeyPem,
      }),
    }, async () => {
      server.use(
        http.post('https://oauth2.googleapis.com/token', () =>
          HttpResponse.json({ access_token: 'gmail-token', expires_in: 3600 })
        ),
        http.get('https://gmail.googleapis.com/gmail/v1/users/:user/messages/:messageId/attachments/:attachmentId', ({ params, request }) => {
          expect(params.user).toBe('admin@andreas-scharf.at')
          expect(params.messageId).toBe('msg-1')
          expect(params.attachmentId).toBe('att-1')
          expect(request.headers.get('authorization')).toBe('Bearer gmail-token')
          return HttpResponse.json({ data: PDF_BYTES.toString('base64url'), size: PDF_BYTES.length })
        }),
        http.post(`${BASE}/Voucher/Factory/uploadTempFile`, () =>
          HttpResponse.json({ objects: { filename: 'gmail-invoice.pdf', pages: 1, mimeType: 'application/pdf' } })
        )
      )

      const result = await uploadVoucherFileFromGmail({
        messageId: 'msg-1',
        attachmentId: 'att-1',
        fileName: 'gmail-invoice.pdf',
        mimeType: 'application/pdf',
        expectedSize: PDF_BYTES.length,
      })

      expect(result.filename).toBe('gmail-invoice.pdf')
      expect(result.size).toBe(PDF_BYTES.length)
    })
  })

  it('requires Gmail auth configuration', async () => {
    await withEnv({
      GOOGLE_WORKSPACE_SUBJECT: undefined,
      GOOGLE_SERVICE_ACCOUNT_KEY_JSON: undefined,
      GOOGLE_SERVICE_ACCOUNT_EMAIL: undefined,
      GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: undefined,
    }, async () => {
      await expect(uploadVoucherFileFromGmail({
        messageId: 'msg-1',
        attachmentId: 'att-1',
      })).rejects.toThrow(/GMAIL_AUTH_FAILED/)
    })
  })
})

describe('createVoucher', () => {
  it('creates voucher with minimal params', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher(baseVoucherParams)
    const v = capturedBody.voucher as Record<string, unknown>
    expect(v.voucherType).toBe('VOU')
    expect(v.status).toBe(50)
    expect(v.supplier).toBeUndefined()
    expect(capturedBody.filename).toBeUndefined()
  })

  it('includes supplierId as supplier object', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({ ...baseVoucherParams, supplierId: '5' })
    const v = capturedBody.voucher as Record<string, unknown>
    expect(v.supplier).toEqual({ id: '5', objectName: 'Contact' })
  })

  it('includes costCentreId as costCentre object', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({ ...baseVoucherParams, costCentreId: 'CC-1' })
    const v = capturedBody.voucher as Record<string, unknown>
    expect(v.costCentre).toEqual({ id: 'CC-1', objectName: 'CostCentre' })
  })

  it('forces taxType="default" when taxRule provided', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({ ...baseVoucherParams, taxRule: 1, taxType: 'eu' })
    const v = capturedBody.voucher as Record<string, unknown>
    expect(v.taxType).toBe('default')
    expect(v.taxRule).toEqual({ id: 1, objectName: 'TaxRule' })
  })

  it('uses provided taxType when no taxRule', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({ ...baseVoucherParams, taxType: 'eu' })
    const v = capturedBody.voucher as Record<string, unknown>
    expect(v.taxType).toBe('eu')
  })

  it('attaches filename when provided', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({ ...baseVoucherParams, filename: 'receipt.pdf' })
    expect(capturedBody.filename).toBe('receipt.pdf')
  })

  it('defaults position net to true when not specified', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({ ...baseVoucherParams })
    const positions = capturedBody.voucherPosSave as Array<Record<string, unknown>>
    expect(positions[0].net).toBe(true)
  })

  it('sends net=false when explicitly set', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({
      ...baseVoucherParams,
      positions: [{ sum: 100, taxRate: 19, accountingTypeId: 50, net: false, comment: 'Note', isAsset: true }],
    })
    const positions = capturedBody.voucherPosSave as Array<Record<string, unknown>>
    expect(positions[0].net).toBe(false)
    expect(positions[0].comment).toBe('Note')
    expect(positions[0].isAsset).toBe(true)
  })

  it('sends all optional voucher fields', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )
    await createVoucher({
      ...baseVoucherParams,
      description: 'Office supplies',
      paymentDeadline: '2024-02-15',
      currency: 'USD',
      voucherType: 'TA',
    })
    const v = capturedBody.voucher as Record<string, unknown>
    expect(v.description).toBe('Office supplies')
    expect(v.paymentDeadline).toBe('2024-02-15')
    expect(v.currency).toBe('USD')
    expect(v.voucherType).toBe('TA')
  })
})

describe('createVoucherWithAttachments', () => {
  it('uploads the source document and creates the voucher with returned filename', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/Voucher/Factory/uploadTempFile`, () =>
        HttpResponse.json({ objects: { filename: 'receipt-token.pdf', pages: 1, mimeType: 'application/pdf' } })
      ),
      http.post(`${BASE}/Voucher/Factory/saveVoucher`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: { voucher: makeVoucher() } })
      })
    )

    const result = await createVoucherWithAttachments({
      ...baseVoucherParams,
      attachments: [{
        source: 'base64',
        fileContent: PDF_BYTES.toString('base64'),
        fileName: 'receipt.pdf',
        mimeType: 'application/pdf',
      }],
    })

    expect(capturedBody.filename).toBe('receipt-token.pdf')
    expect(result.voucher.id).toBeDefined()
    expect(result.attachment.filename).toBe('receipt-token.pdf')
  })

  it('rejects multiple attachments until sevdesk multi-file support is verified', async () => {
    await expect(createVoucherWithAttachments({
      ...baseVoucherParams,
      attachments: [
        { source: 'base64', fileContent: PDF_BYTES.toString('base64'), fileName: 'a.pdf' },
        { source: 'base64', fileContent: PDF_BYTES.toString('base64'), fileName: 'b.pdf' },
      ],
    })).rejects.toThrow(/exactly one attachment/)
  })
})

describe('updateVoucher', () => {
  it('sends only provided fields', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.put(`${BASE}/Voucher/20`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucher() })
      })
    )
    await updateVoucher({ id: '20', description: 'Updated' })
    expect(capturedBody.description).toBe('Updated')
    expect(capturedBody.paymentDeadline).toBeUndefined()
  })

  it('updates costCentre when costCentreId provided', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.put(`${BASE}/Voucher/20`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucher() })
      })
    )
    await updateVoucher({ id: '20', costCentreId: 'CC-2', deliveryDate: '2024-02-01', paymentDeadline: '2024-02-15' })
    expect(capturedBody.costCentre).toEqual({ id: 'CC-2', objectName: 'CostCentre' })
    expect(capturedBody.deliveryDate).toBe('2024-02-01')
  })
})

describe('deleteVoucher', () => {
  it('sends DELETE', async () => {
    let deleted = false
    server.use(
      http.delete(`${BASE}/Voucher/20`, () => {
        deleted = true
        return new HttpResponse(null, { status: 200 })
      })
    )
    await deleteVoucher({ id: '20' })
    expect(deleted).toBe(true)
  })
})

describe('bookVoucherPayment', () => {
  it('books payment with defaults', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.put(`${BASE}/Voucher/20/bookAmount`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucher({ paidAmount: 119 }) })
      })
    )
    await bookVoucherPayment({ id: '20', amount: 119 })
    expect(capturedBody.amount).toBe(119)
    expect(capturedBody.type).toBe('N')
    expect(capturedBody.checkAccount).toBeUndefined()
  })

  it('includes checkAccount and checkAccountTransaction when provided', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.put(`${BASE}/Voucher/20/bookAmount`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucher() })
      })
    )
    await bookVoucherPayment({
      id: '20',
      amount: 100,
      date: '2024-01-15',
      checkAccountId: 'CA-1',
      checkAccountTransactionId: 'CAT-1',
      type: 'N',
    })
    expect(capturedBody.checkAccount).toEqual({ id: 'CA-1', objectName: 'CheckAccount' })
    expect(capturedBody.checkAccountTransaction).toEqual({ id: 'CAT-1', objectName: 'CheckAccountTransaction' })
  })
})

describe('enshrineVoucher', () => {
  it('calls enshrine endpoint', async () => {
    let called = false
    server.use(
      http.put(`${BASE}/Voucher/20/enshrine`, () => {
        called = true
        return HttpResponse.json({ objects: makeVoucher() })
      })
    )
    await enshrineVoucher({ id: '20' })
    expect(called).toBe(true)
  })
})

describe('voucher positions', () => {
  it('listVoucherPositions sends bracketed params', async () => {
    let url = ''
    server.use(
      http.get(`${BASE}/VoucherPos`, ({ request }) => {
        url = request.url
        return HttpResponse.json({ objects: [makeVoucherPos()] })
      })
    )
    await listVoucherPositions({ voucherId: '20' })
    expect(url).toContain('voucher%5Bid%5D=20')
  })

  it('getVoucherPosition returns a position', async () => {
    const result = await getVoucherPosition({ id: '200' })
    expect(result.id).toBe('200')
  })

  it('createVoucherPosition with comment', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/VoucherPos`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucherPos() })
      })
    )
    await createVoucherPosition({ voucherId: '20', sum: 100, taxRate: 19, accountingTypeId: 50, comment: 'Test', isAsset: true, net: true })
    expect(capturedBody.voucher).toEqual({ id: '20', objectName: 'Voucher' })
    expect(capturedBody.comment).toBe('Test')
    expect(capturedBody.isAsset).toBe(true)
  })

  it('createVoucherPosition with net=false when explicitly set', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.post(`${BASE}/VoucherPos`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucherPos() })
      })
    )
    await createVoucherPosition({ voucherId: '20', sum: 100, taxRate: 19, accountingTypeId: 50, net: false })
    expect(capturedBody.net).toBe(false)
    expect(capturedBody.comment).toBeUndefined()
  })

  it('updateVoucherPosition sends provided fields', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.put(`${BASE}/VoucherPos/200`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucherPos() })
      })
    )
    await updateVoucherPosition({ id: '200', sum: 200, taxRate: 7, comment: 'Updated' })
    expect(capturedBody.sum).toBe(200)
    expect(capturedBody.comment).toBe('Updated')
  })

  it('updateVoucherPosition with no optional fields (false branches)', async () => {
    let capturedBody: Record<string, unknown> = {}
    server.use(
      http.put(`${BASE}/VoucherPos/200`, async ({ request }) => {
        capturedBody = await request.json() as Record<string, unknown>
        return HttpResponse.json({ objects: makeVoucherPos() })
      })
    )
    await updateVoucherPosition({ id: '200' })
    expect(capturedBody.sum).toBeUndefined()
    expect(capturedBody.taxRate).toBeUndefined()
    expect(capturedBody.comment).toBeUndefined()
  })

  it('deleteVoucherPosition sends DELETE', async () => {
    let deleted = false
    server.use(
      http.delete(`${BASE}/VoucherPos/200`, () => {
        deleted = true
        return new HttpResponse(null, { status: 200 })
      })
    )
    await deleteVoucherPosition({ id: '200' })
    expect(deleted).toBe(true)
  })
})

describe('formatVoucher', () => {
  it('formats voucher with supplierName', () => {
    const v = makeVoucher({ supplierName: 'ACME GmbH', description: 'Test', payDate: '2024-01-20', paidAmount: 100, deliveryDate: '2024-01-15', creditDebit: 'D', status: '100' })
    const output = formatVoucher(v)
    expect(output).toContain('Supplier: ACME GmbH')
    expect(output).toContain('Description: Test')
    expect(output).toContain('Pay Date: 2024-01-20')
    expect(output).toContain('Paid Amount: 100')
    expect(output).toContain('Delivery Date: 2024-01-15')
    expect(output).toContain('Debit (Expense)')
    expect(output).toContain('Unpaid')
  })

  it('shows supplier ID when no supplierName', () => {
    const v = makeVoucher({ supplierName: null, supplier: { id: '5', objectName: 'Contact' } })
    const output = formatVoucher(v)
    expect(output).toContain('Supplier ID: 5')
  })

  it('formats voucher status 50 (Draft)', () => {
    const output = formatVoucher(makeVoucher({ status: '50' }))
    expect(output).toContain('Draft')
  })

  it('formats voucher status 1000 (Paid)', () => {
    const output = formatVoucher(makeVoucher({ status: '1000' }))
    expect(output).toContain('Paid')
  })

  it('formats unknown status', () => {
    const output = formatVoucher(makeVoucher({ status: '999' }))
    expect(output).toContain('Unknown (999)')
  })

  it('formats creditDebit C as Credit', () => {
    const output = formatVoucher(makeVoucher({ creditDebit: 'C' }))
    expect(output).toContain('Credit (Income)')
  })

  it('skips optional fields when null', () => {
    const v = makeVoucher({ supplierName: null, supplier: null, description: null, payDate: null, paidAmount: null, deliveryDate: null })
    const output = formatVoucher(v)
    expect(output).not.toContain('Supplier:')
    expect(output).not.toContain('Description:')
    expect(output).not.toContain('Pay Date:')
    expect(output).not.toContain('Paid Amount:')
  })

  it('skips Tax Type line when taxType is null', () => {
    const v = makeVoucher({ taxType: null as unknown as string })
    const output = formatVoucher(v)
    expect(output).not.toContain('Tax Type:')
  })
})

describe('formatVouchersList', () => {
  it('returns "No vouchers found." for empty array', () => {
    expect(formatVouchersList([])).toBe('No vouchers found.')
  })

  it('lists vouchers including credit type', () => {
    const vCR = makeVoucher({ id: '1', creditDebit: 'C', supplierName: 'Vendor' })
    const vDR = makeVoucher({ id: '2', creditDebit: 'D', supplierName: null })
    const output = formatVouchersList([vCR, vDR])
    expect(output).toContain('CR')
    expect(output).toContain('DR')
    expect(output).toContain('Vendor')
    expect(output).toContain('Unknown')
  })
})

describe('format functions', () => {
  it('formatVoucherResult includes action', () => {
    expect(formatVoucherResult(makeVoucher(), 'created')).toContain('created successfully')
  })

  it('formatVoucherDeleteResult includes ID', () => {
    expect(formatVoucherDeleteResult('20')).toBe('Voucher 20 deleted successfully.')
  })

  it('formatVoucherPaymentResult includes amount and ID', () => {
    const output = formatVoucherPaymentResult(makeVoucher({ id: '20', paidAmount: 119 }), 119)
    expect(output).toContain('119')
    expect(output).toContain('20')
  })

  it('formatEnshrineResult includes voucher ID', () => {
    expect(formatEnshrineResult(makeVoucher({ id: '20' }))).toContain('20')
  })

  it('formatUploadResult with all fields', () => {
    const output = formatUploadResult({ filename: 'test.pdf', pages: 3, mimeType: 'application/pdf', originMimeType: 'image/jpeg' })
    expect(output).toContain('test.pdf')
    expect(output).toContain('Pages: 3')
    expect(output).toContain('MIME Type: application/pdf')
    expect(output).toContain('Original MIME Type: image/jpeg')
  })

  it('formatUploadResult without optional fields', () => {
    const output = formatUploadResult({ filename: 'test.pdf' })
    expect(output).toContain('test.pdf')
    expect(output).not.toContain('Pages:')
  })
})

describe('formatVoucherPosition', () => {
  it('formats position with comment and isAsset', () => {
    const pos = makeVoucherPos({ comment: 'My comment', isAsset: true })
    const output = formatVoucherPosition(pos)
    expect(output).toContain('Comment: My comment')
    expect(output).toContain('Is Asset: Yes')
  })

  it('formats position without optional fields', () => {
    const pos = makeVoucherPos({ comment: null, isAsset: false })
    const output = formatVoucherPosition(pos)
    expect(output).not.toContain('Comment:')
    expect(output).not.toContain('Is Asset:')
  })
})

describe('formatVoucherPositionsList', () => {
  it('returns message for empty array', () => {
    expect(formatVoucherPositionsList([])).toBe('No voucher positions found.')
  })

  it('lists positions', () => {
    const output = formatVoucherPositionsList([makeVoucherPos()])
    expect(output).toContain('Found 1 position(s)')
  })
})

describe('position format functions', () => {
  it('formatVoucherPositionResult includes action', () => {
    expect(formatVoucherPositionResult(makeVoucherPos(), 'created')).toContain('created successfully')
  })

  it('formatVoucherPositionDeleteResult includes ID', () => {
    expect(formatVoucherPositionDeleteResult('200')).toBe('Voucher position 200 deleted successfully.')
  })
})
