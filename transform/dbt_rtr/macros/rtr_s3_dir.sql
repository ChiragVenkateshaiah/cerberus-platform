{#
  18.6: a model's s3_data_dir from an environment variable, so no bucket name (it holds
  the account number) is written in the repository. At parse time `execute` is false and
  a placeholder is used, so `dbt parse` in CI needs no variable. In a real run an unset
  variable stops the build.
#}
{% macro rtr_s3_dir(env_name) %}
    {%- set bucket = env_var(env_name, '') -%}
    {%- if execute and bucket == '' -%}
        {{ exceptions.raise_compiler_error('Set the environment variable ' ~ env_name ~ ' (the E1 bucket name).') }}
    {%- endif -%}
    {{- 's3://' ~ (bucket if bucket != '' else 'unset-bucket') ~ '/' -}}
{% endmacro %}
