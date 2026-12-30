"""Fail closed unless every required disposable integration fixture passed once."""
import sys
import xml.etree.ElementTree as ET
from collections import Counter

required = {
    "EmployeeInvitationLifecycleAndIsolation",
    "EmployeeHttpAuthorizationAndRevocation",
    "Only_the_paired_browser_can_lock_a_person_out_and_easy_pins_are_refused",
    "Managers_reset_only_their_own_frontline_staff_and_people_change_their_own_pin",
    "A_till_lists_its_outlets_staff_signs_one_in_at_a_time_and_stops_when_removed",
    "Sign_ins_wrong_tries_and_lockouts_are_listed_and_sign_out_everywhere_ends_access",
    "Entries_are_scoped_searchable_and_never_lost",
    "Opening_a_customer_profile_is_recorded_once_without_their_name_or_number",
    "Menu_and_settings_changes_keep_who_the_old_value_and_the_new_one",
    "Reprints_are_recorded_and_repeats_are_counted_for_each_person",
    "A_check_names_what_was_altered_and_downloads_are_recorded",
    "A_super_admin_limits_owners_and_admins_and_the_restaurant_cannot_undo_it",
    "A_person_keeps_several_devices_until_one_is_removed_or_the_pin_is_reset",
    "Codes_are_unique_per_restaurant_changeable_and_approval_tries_count_separately",
    "LifecycleConcurrencyAndIsolation",
    "LifecyclePricingIsolationAndRaces",
    "DatabaseBackedAuthenticatedHttpLifecycle",
    "DatabaseBackedConcurrentOrdersAndDiningNotifications",
    "DispatchRoutingSnapshotsAndConcurrentRetries",
    "TenantIsolation_IdempotentRestock_Concurrency_And_AppendOnlyLedger",
    "TokensReplayOrdersAndClosure",
    "OpensWithCustomerAndAddressThenClosesLikeTakeaway",
    "TableTicketSendsRetriesAndRefusals",
    "SentItemsAreCancelledBillCorrectlyWithApproval",
    "OneBillCoversEveryKotOnTheTableThenIsPaidAndSettled",
    "TableBillUsesTheTaxRulesSavedForTheOutlet",
    "AnApprovedFreeBillHasNoTaxClosesTheVisitAndIsReportedOnItsOwn",
    "AReturnedDishIsRefundedOnceWithItsOwnCreditNote",
    "AWholeMenuIsSavedTogetherAndOnlyOnce",
    "ManyDishesChangeTogetherAndAPriceRiseAppliesOnlyOnce",
    "ASharedAddOnGroupIsEditedOnceForEveryDish",
    "AreaPricePackingChargeAndHsnCodeReachTheOrderAndTheBill",
    "ADishOnATimedMenuIsSoldOnlyWhileThatMenuIsOn",
    "AComboPrintsItsContentsAndStopsSellingWhenAPartRunsOut",
    "BulkAddAndBulkEditSetTheNewFields",
    "WaiterLinksChangesAndRemovesTheCustomerAndTheBillKeepsACopy",
    "ManagerFindsACustomerSeesTheirHistoryAndEditsTheProfile",
    "ManagerTagsACustomerAndTheTicketShowsTheTagsAndAllergyNote",
    "ConsentIsLoggedExportIsOwnerOnlyAndErasureBlanksTheCustomerAndTheirBills",
    "LoadsPaidDaysEmptyDaysAndCashVarianceWithoutThrowing",
    "SettledSalesGstAndPaymentsReconcileForADateRange",
    "WaiterAssignmentShowsOnTheFloorAndInSales",
    "OpenItemSendsToTheChosenStationAndAppearsInSales",
    "SimulatedAggregatorOrderIsAcceptedMappedAndReported",
    "TableCodesAreCreatedOnceReplacedAndScopedToTheOutlet",
    "GuestSeesTheOutletMenuAndSendsAnOrderForStaffToAccept",
    "StaffAcceptGuestOrdersOnceOrDeclineThemWithAReason",
    "GstinSavedFromTheTicketPrintsOnTheBillAndStaysWithIt",
    "TaggedCustomerGetsTheirBestDiscountAndItIsCheckedAgainAtIssue",
    "SettledBillsEarnPointsOnceAndRefundsTakeThemBack",
    "AlertsFollowAnOrderFromTheGuestToTheTable",
}
root = ET.parse(sys.argv[1]).getroot()
rows = root.findall(".//{*}UnitTestResult")
names = Counter(row.get("testName", "").rsplit(".", 1)[-1] for row in rows)
if names != Counter(required) or any(row.get("outcome") != "Passed" for row in rows):
    raise SystemExit(f"Required integration fixtures missing, duplicated or unsuccessful: {[(r.get('testName'), r.get('outcome')) for r in rows]}")
print(f"All {len(required)} named disposable integration fixtures passed exactly once.")
