{#
  18.6: the run_id values of this build as a SQL list, from the `rtr_run_ids` var that
  rtr_load.py (PR B) fills after its gate. Fails closed: an empty var stops the build, so
  a forgotten --vars never silently loads nothing. Each id is checked against the
  generator's run_id pattern before it goes into SQL. At parse time (`execute` false) it
  returns a placeholder so `dbt parse` works.
#}
{% macro rtr_run_id_list() %}
    {%- set run_ids = var('rtr_run_ids', []) -%}
    {%- if not execute -%}
        {{- "'parse-placeholder'" -}}
    {%- else -%}
        {%- if run_ids is string or run_ids | length == 0 -%}
            {{ exceptions.raise_compiler_error("var rtr_run_ids is empty: pass a list, for example --vars '{rtr_run_ids: [e1-dev-001]}'. rtr_load.py writes it after the load gate.") }}
        {%- endif -%}
        {%- for r in run_ids -%}
            {%- if not modules.re.match('^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$', r | string) -%}
                {{ exceptions.raise_compiler_error('rtr_run_ids has an invalid run_id.') }}
            {%- endif -%}
            '{{ r }}'{% if not loop.last %}, {% endif %}
        {%- endfor -%}
    {%- endif -%}
{% endmacro %}
