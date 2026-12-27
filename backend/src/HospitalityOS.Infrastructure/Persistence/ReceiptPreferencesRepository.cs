using HospitalityOS.Application.Abstractions.Tenancy;
using Microsoft.Extensions.Configuration;
using Npgsql;
using NpgsqlTypes;

namespace HospitalityOS.Infrastructure.Persistence;

public sealed class ReceiptPreferencesRepository(IConfiguration configuration) : IReceiptPreferencesRepository
{
    private readonly string connectionString = configuration.GetConnectionString("DefaultConnection")
        ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection must be configured.");
    private const string Columns = "receipt_paper_width, receipt_footer, receipt_show_payment, "
        + "receipt_show_gstin, receipt_show_fssai, receipt_show_address, receipt_show_phone, receipt_show_legal_name";
    // to_jsonb reads the layout columns by name, so a database without the bill layout update answers null for them.
    private const string LayoutColumns = "j->>'receipt_header', j->>'receipt_header_align', j->>'receipt_text_size', "
        + "(j->>'receipt_show_item_rate')::boolean, (j->>'receipt_show_modifiers')::boolean, (j->>'receipt_show_item_tax')::boolean, "
        + "(j->>'receipt_show_customer')::boolean, (j->>'receipt_show_delivery_address')::boolean, "
        + "(j->>'receipt_show_waiter')::boolean";

    public async Task<ReceiptPreferences?> GetAsync(Guid tenantId, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        await using var command = new NpgsqlCommand(
            $"SELECT {Columns}, {LayoutColumns} FROM public.tenants t CROSS JOIN LATERAL to_jsonb(t) j WHERE t.id = @tenantId", connection);
        command.Parameters.AddWithValue("tenantId", tenantId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
        bool? Flag(int i) => reader.IsDBNull(i) ? null : reader.GetBoolean(i);
        return new ReceiptPreferences(reader.GetInt32(0), reader.GetString(1), reader.GetBoolean(2),
            reader.GetBoolean(3), reader.GetBoolean(4), reader.GetBoolean(5), reader.GetBoolean(6), reader.GetBoolean(7),
            Text(8), Text(9), Text(10), Flag(11), Flag(12), Flag(13), Flag(14), Flag(15), Flag(16));
    }

    public async Task<ReceiptPreferences?> SaveAsync(Guid tenantId, ReceiptPreferences value, CancellationToken ct)
    {
        if (await GetAsync(tenantId, ct) is not { } current) return null;
        var layout = value.Header is not null || value.HeaderAlign is not null || value.TextSize is not null
            || value.ShowItemRate is not null || value.ShowModifiers is not null || value.ShowItemTax is not null;
        if (layout && current.TextSize is null)
            throw new InvalidOperationException("Bill layout settings are not set up in this database.");
        var delivery = current.ShowCustomer is not null || current.ShowDeliveryAddress is not null;
        var waiter = current.ShowWaiter is not null;
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        await using var transaction = await connection.BeginNamedTransactionAsync(ct);
        await using var command = new NpgsqlCommand($"""
            UPDATE public.tenants
               SET receipt_paper_width = @width, receipt_footer = @footer, receipt_show_payment = @payment,
                   receipt_show_gstin = COALESCE(@gstin, receipt_show_gstin),
                   receipt_show_fssai = COALESCE(@fssai, receipt_show_fssai),
                   receipt_show_address = COALESCE(@address, receipt_show_address),
                   receipt_show_phone = COALESCE(@phone, receipt_show_phone),
                   receipt_show_legal_name = COALESCE(@legal_name, receipt_show_legal_name),
                   {(layout ? """
                   receipt_header = COALESCE(@header, receipt_header),
                   receipt_header_align = COALESCE(@align, receipt_header_align),
                   receipt_text_size = COALESCE(@size, receipt_text_size),
                   receipt_show_item_rate = COALESCE(@rate, receipt_show_item_rate),
                   receipt_show_modifiers = COALESCE(@modifiers, receipt_show_modifiers),
                   receipt_show_item_tax = COALESCE(@item_tax, receipt_show_item_tax),
                   """ : "")}
                   {(delivery ? """
                   receipt_show_customer = COALESCE(@show_customer, receipt_show_customer),
                   receipt_show_delivery_address = COALESCE(@show_delivery, receipt_show_delivery_address),
                   """ : "")}
                   {(waiter ? """
                   receipt_show_waiter = COALESCE(@show_waiter, receipt_show_waiter),
                   """ : "")}
                   updated_at = now()
             WHERE id = @tenantId
            """, connection, transaction);
        void Add(string name, NpgsqlDbType type, object? v) => command.Parameters.AddWithValue(name, type, v ?? DBNull.Value);
        command.Parameters.AddWithValue("tenantId", tenantId);
        command.Parameters.AddWithValue("width", value.PaperWidth);
        command.Parameters.AddWithValue("footer", value.Footer);
        command.Parameters.AddWithValue("payment", value.ShowPayment);
        Add("gstin", NpgsqlDbType.Boolean, value.ShowGstin);
        Add("fssai", NpgsqlDbType.Boolean, value.ShowFssai);
        Add("address", NpgsqlDbType.Boolean, value.ShowAddress);
        Add("phone", NpgsqlDbType.Boolean, value.ShowPhone);
        Add("legal_name", NpgsqlDbType.Boolean, value.ShowLegalName);
        if (layout)
        {
            Add("header", NpgsqlDbType.Text, value.Header);
            Add("align", NpgsqlDbType.Text, value.HeaderAlign);
            Add("size", NpgsqlDbType.Text, value.TextSize);
            Add("rate", NpgsqlDbType.Boolean, value.ShowItemRate);
            Add("modifiers", NpgsqlDbType.Boolean, value.ShowModifiers);
            Add("item_tax", NpgsqlDbType.Boolean, value.ShowItemTax);
        }
        if (delivery)
        {
            Add("show_customer", NpgsqlDbType.Boolean, value.ShowCustomer);
            Add("show_delivery", NpgsqlDbType.Boolean, value.ShowDeliveryAddress);
        }
        if (waiter)
            Add("show_waiter", NpgsqlDbType.Boolean, value.ShowWaiter);
        if (await command.ExecuteNonQueryAsync(ct) != 1) return null;
        await transaction.CommitAsync(ct);
        return await GetAsync(tenantId, ct);
    }
}
