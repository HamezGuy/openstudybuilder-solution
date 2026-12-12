<template>
  <div style="overflow-x: auto">
    <v-skeleton-loader
      v-if="studiesCompoundsStore.studyCompounds__Loading"
      class="mx-auto"
      max-width="800px"
      type="table-heading, table-thead, table-tbody"
    />
    <div
      v-if="
        !studiesCompoundsStore.studyCompounds__Loading &&
        !studiesCompoundsStore.studyCompounds.length
      "
      class="mx-4 my-8"
    >
      {{ $t('InterventionOverview.no_intervention_selected') }}
    </div>
    <table
      v-if="
        !studiesCompoundsStore.studyCompounds__Loading &&
        studiesCompoundsStore.studyCompounds.length
      "
      class="mt-4"
      :aria-label="$t('InterventionOverview.table_caption')"
    >
      <thead>
        <tr>
          <th class="no-border" scope="col" />
          <th :colspan="cols" scope="col">
            {{ $t('InterventionOverview.study_compounds') }}
          </th>
        </tr>
        <tr>
          <th scope="col">
            {{ $t('InterventionOverview.first_col_title') }}
          </th>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`header-${index}`"
          >
            <template v-if="studyCompound.compound">
              {{ studyCompound.compound.name }}
            </template>
          </td>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>{{ $t('InterventionOverview.compound_aliases') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`alias-${index}`"
            class="no-padding"
          >
            <table v-if="studyCompound.compound" class="no-border">
              <tbody>
                <tr
                  v-for="(alias, aliasIndex) in compoundAliases[
                    studyCompound.compound.uid
                  ]"
                  :key="`alias-${index}-${aliasIndex}`"
                  class="no-padding"
                  :class="{ 'border-top': aliasIndex > 0 }"
                >
                  <td class="no-border">
                    {{
                      $t('InterventionOverview.alias_with_preferred', {
                        alias: alias.name,
                        preferred: $filters.yesno(alias.is_preferred_synonym),
                      })
                    }}
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
        <tr>
          <td>{{ $t('InterventionOverview.compound_def') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`def-${index}`"
          >
            <template v-if="studyCompound.compound">
              {{ studyCompound.compound.definition }}
            </template>
          </td>
        </tr>
        <tr>
          <td>{{ $t('InterventionOverview.medicinal_product') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`mp-${index}`"
          >
            {{
              studyCompound.medicinal_product
                ? studyCompound.medicinal_product.name
                : '-'
            }}
          </td>
        </tr>
        <tr>
          <td>{{ $t('InterventionOverview.type_of_treatment') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`tot-${index}`"
          >
            {{
              studyCompound.type_of_treatment
                ? studyCompound.type_of_treatment.term_name
                : ''
            }}
          </td>
        </tr>
        <tr>
          <td>{{ $t('InterventionOverview.reason_for_missing') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`rfm-${index}`"
          >
            <template v-if="studyCompound.reason_for_missing_null_value">
              {{ studyCompound.reason_for_missing_null_value.term_name }}
            </template>
          </td>
        </tr>
        <tr>
          <td>{{ $t('InterventionOverview.compound_dosing') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`dosing-${index}`"
            class="no-padding"
          >
            <table
              v-if="studiesCompoundsStore.studyCompoundDosings"
              class="no-border"
            >
              <tr
                v-for="(
                  compoundDosing, dosingIndex
                ) in studiesCompoundsStore.studyCompoundDosings.filter(
                  (d) =>
                    d.study_compound.study_compound_uid ===
                    studyCompound.study_compound_uid
                )"
                :key="`lg-${index}-${dosingIndex}`"
                :class="{ 'border-top': dosingIndex > 0 }"
              >
                <td class="no-border half-size">
                  {{ dosingLine(compoundDosing) }}
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td>{{ $t('InterventionOverview.dispensed_in') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`dispensed-${index}`"
          >
            {{ studyCompound.medicinal_product?.dispenser?.name }}
          </td>
        </tr>
        <tr>
          <td>{{ $t('InterventionOverview.delivery_device') }}</td>
          <td
            v-for="(
              studyCompound, index
            ) in studiesCompoundsStore.studyCompounds"
            :key="`device-${index}`"
          >
            {{ studyCompound.medicinal_product?.delivery_device?.name }}
          </td>
        </tr>
        <tr>
          <td :colspan="1 + studiesCompoundsStore.studyCompounds.length">
            <v-btn
              variant="text"
              :aria-expanded="showProducts"
              @click="toggleProducts"
            >
              {{ $t('Workspace.product_details') }}
              <v-icon
                :icon="showProducts ? 'mdi-chevron-up' : 'mdi-chevron-down'"
              />
            </v-btn>
            <span v-if="productStatus === 'loading'" role="status">
              <span aria-hidden="true">…</span>
              <span class="d-sr-only">{{ $t('_global.loading') }}</span>
            </span>
            <span v-if="productStatus === 'error'" role="alert">
              {{ $t('Workspace.detail_unavailable') }}
              <v-btn variant="text" @click="loadProducts">{{
                $t('_global.retry')
              }}</v-btn>
            </span>
          </td>
        </tr>
        <template v-if="showProducts">
          <tr
            v-for="attribute in ['dosage_forms', 'routes_of_administration']"
            :key="attribute"
          >
            <td>
              {{
                $t(
                  attribute === 'dosage_forms'
                    ? 'InterventionOverview.pharmaceutical_dosage_form'
                    : 'InterventionOverview.route_of_admin'
                )
              }}
            </td>
            <td
              v-for="(compound, index) in studiesCompoundsStore.studyCompounds"
              :key="index"
            >
              <div v-for="product in productsFor(compound)" :key="product.uid">
                {{
                  $t('InterventionOverview.product_terms', {
                    product: product.derived_name || product.uid,
                    terms: termNames(product[attribute]),
                  })
                }}
              </div>
            </td>
          </tr>
          <tr>
            <td>{{ $t('InterventionOverview.active_substances') }}</td>
            <td
              v-for="(
                studyCompound, index
              ) in studiesCompoundsStore.studyCompounds"
              :key="`sub-${index}`"
              class="no-padding"
            >
              <template v-if="productsFor(studyCompound).length">
                <table
                  v-for="(ingredient, ingrIndex) in productsFor(
                    studyCompound
                  ).flatMap(getPharmaProductIngredients)"
                  :key="`ingredient-${index}-${ingredient.id}`"
                  :class="{ 'border-top': ingrIndex > 0 }"
                >
                  <tbody class="ingredient">
                    <tr>
                      <td class="no-border half-size">
                        {{ ingredient.title }}
                        <!-- Each line is one message: the label (bold) and the value as read. -->
                        <template
                          v-for="row in ingredientRows(ingredient)"
                          :key="row.label"
                        >
                          <br />
                          <i18n-t
                            keypath="InterventionOverview.labelled_value"
                            scope="global"
                          >
                            <template #label>
                              <span>{{ $t(row.label) }}</span>
                            </template>
                            <template #value>{{ row.value }}</template>
                          </i18n-t>
                        </template>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </template>
            </td>
          </tr>
        </template>
      </tbody>
    </table>
  </div>
</template>

<script>
import { computed } from 'vue'
import compoundAliases from '@/api/concepts/compoundAliases'
import { useStudiesCompoundsStore } from '@/stores/studies-compounds'
import { useStudiesGeneralStore } from '@/stores/studies-general'
import pharmaceuticalProductsApi from '@/api/concepts/pharmaceuticalProducts'
import { usePharmaceuticalProducts } from '@/composables/pharmaceuticalProducts'
const { getIngredientName } = usePharmaceuticalProducts()

export default {
  setup() {
    const studiesCompoundsStore = useStudiesCompoundsStore()
    const studiesGeneralStore = useStudiesGeneralStore()
    return {
      selectedStudy: computed(() => studiesGeneralStore.selectedStudy),
      studiesCompoundsStore,
    }
  },
  data() {
    return {
      compoundAliases: {},
      pharmaceuticalProducts: {},
      productStatus: 'idle',
      showProducts: false,
    }
  },
  computed: {
    cols() {
      return this.studiesCompoundsStore.studyCompounds.length
        ? this.studiesCompoundsStore.studyCompounds.length
        : 1
    },
  },
  watch: {
    studyCompounds() {
      this.getAllCompoundAliases()
    },
  },
  mounted() {
    this.studiesCompoundsStore
      .fetchStudyCompounds({
        studyUid: this.selectedStudy.uid,
        page_size: 0,
      })
      .then(() => {
        this.getAllCompoundAliases()
      })
    this.studiesCompoundsStore.fetchStudyCompoundDosings(
      this.selectedStudy.uid,
      0
    )
  },
  methods: {
    // One line per dosing of the compound: the study element's short name, the dose and the dose frequency, each
    // as read, in one message. A dosing has either a library dose value or a study level free text one, so the
    // free text shows in its place.
    dosingLine(compoundDosing) {
      const element = compoundDosing.study_element.short_name
      const dose = compoundDosing.dose_value
        ? [
            compoundDosing.dose_value.value,
            compoundDosing.dose_value.unit_label,
          ].join(' ')
        : compoundDosing.free_text_dose_value
      const frequency = this.displayDoseFrequencies(compoundDosing)
      if (dose && frequency) {
        return this.$t('InterventionOverview.dosing_dose_frequency', {
          element,
          dose,
          frequency,
        })
      }
      if (dose) {
        return this.$t('InterventionOverview.dosing_dose', { element, dose })
      }
      if (frequency) {
        return this.$t('InterventionOverview.dosing_frequency', {
          element,
          frequency,
        })
      }
      return this.$t('InterventionOverview.dosing_element', { element })
    },
    // The names of a product's terms as read, in a list worded for the interface language.
    termNames(terms) {
      return (
        (terms || [])
          .map((term) => term.term_name)
          .join(this.$t('StudyMetadataSummary.value_separator')) || '—'
      )
    },
    // The lines under an ingredient's name: each label's key and the value as read.
    ingredientRows(ingredient) {
      return [
        ['InterventionOverview.half_life', ingredient.halfLife],
        ['InterventionOverview.lag_time', ingredient.lagTimes],
        ['InterventionOverview.analyte_number', ingredient.analyte_number],
        ['InterventionOverview.compound_number_long', ingredient.long_number],
        ['InterventionOverview.compound_number_short', ingredient.short_number],
        ['InterventionOverview.inn', ingredient.inn],
      ].map(([label, value]) => ({ label, value }))
    },
    displayDoseFrequencies(compoundDosing) {
      // Either the library term or the study level free text, never both. Keeps
      // returning '' so callers can use it as their own v-if guard.
      return (
        compoundDosing.dose_frequency?.term_name ||
        compoundDosing.free_text_dose_frequency ||
        ''
      )
    },
    getCompoundAliases(compoundUid) {
      const params = {
        filters: {
          compound_uid: { v: [compoundUid], op: 'eq' },
        },
      }
      compoundAliases.getFiltered(params).then((resp) => {
        this.compoundAliases[compoundUid] = resp.data.items.sort((a, b) =>
          a.is_preferred_synonym > b.is_preferred_synonym ? -1 : 1
        )
      })
    },
    getAllCompoundAliases() {
      for (const studyCompound of this.studiesCompoundsStore.studyCompounds) {
        if (
          !studyCompound.compound ||
          this.compoundAliases[studyCompound.compound.uid] !== undefined
        ) {
          continue
        }
        this.compoundAliases[studyCompound.compound.uid] = []
        this.getCompoundAliases(studyCompound.compound.uid)
      }
    },
    productsFor(compound) {
      return (compound.medicinal_product?.pharmaceutical_products || [])
        .map((item) => this.pharmaceuticalProducts[item.uid])
        .filter(Boolean)
    },
    toggleProducts() {
      this.showProducts = !this.showProducts
      if (this.showProducts && this.productStatus === 'idle')
        this.loadProducts()
    },
    async loadProducts() {
      this.productStatus = 'loading'
      const ids = new Set(
        this.studiesCompoundsStore.studyCompounds.flatMap((compound) =>
          (compound.medicinal_product?.pharmaceutical_products || []).map(
            (item) => item.uid
          )
        )
      )
      const reads = await Promise.allSettled(
        [...ids]
          .filter((uid) => uid && !this.pharmaceuticalProducts[uid])
          .map(async (uid) => {
            const { data } = await pharmaceuticalProductsApi.getObject(uid)
            this.pharmaceuticalProducts[uid] = data
          })
      )
      this.productStatus = reads.some((result) => result.status === 'rejected')
        ? 'error'
        : 'ready'
    },
    getPharmaProductIngredients(pharmaProduct) {
      let productIngredients = (pharmaProduct.formulations || []).map(
        (formulation) => {
          return (formulation.ingredients || []).map((ingredient) => {
            return {
              id: `${pharmaProduct.uid}-ingredient-${ingredient.active_substance?.uid}`,
              title: ingredient.active_substance
                ? getIngredientName(ingredient)
                : '—',
              halfLife:
                ingredient.half_life?.value != null
                  ? `${ingredient.half_life.value} ${ingredient.half_life.unit_label}`
                  : '',
              lagTimes: (ingredient.lag_times || [])
                .map(
                  (lag_time) =>
                    `${lag_time?.value} ${lag_time?.unit_label} (${lag_time?.sdtm_domain_label})`
                )
                .join(this.$t('StudyMetadataSummary.value_separator')),
              strength: `${ingredient.strength?.value} ${ingredient.strength?.unit_label}`,
              long_number: ingredient.active_substance?.long_number
                ? ingredient.active_substance?.long_number
                : '-',
              short_number: ingredient.active_substance?.short_number
                ? ingredient.active_substance?.short_number
                : '-',
              inn: ingredient.active_substance?.inn
                ? ingredient.active_substance?.inn
                : '-',
              analyte_number: ingredient.active_substance?.analyte_number
                ? ingredient.active_substance?.analyte_number
                : '-',
            }
          })
        }
      )
      productIngredients = productIngredients
        .flatMap((x) => x)
        .sort((a, b) => a.title.localeCompare(b.title))
      return productIngredients
    },
  },
}
</script>

<style scoped lang="scss">
table {
  width: 100%;
  text-align: left;

  border-spacing: 0px;
  border-collapse: collapse;
}
.no-border {
  border: 0 !important;
}
.border-left {
  border: 0;
  border-left: 1px solid black;
}
.border-top {
  border: 0;
  border-top: 1px solid black;
}
.no-padding {
  padding: 0;
}
.half-size {
  width: 50%;
}
tr {
  padding: 4px;
}
td,
th {
  border: 1px solid black;
  padding: 4px 8px;
  vertical-align: top;
}

.ingredient span {
  font-weight: 500;
  padding-left: 12px;
}
</style>
