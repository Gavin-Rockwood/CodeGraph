"""
Moving average.
"""
function smooth(values::Vector{Float64}, width::Int = 3)
    n = length(values)
    [mean_of(values[max(1, i - width):min(n, i + width)]) for i in 1:n]
end

mean_of(v) = sum(v) / length(v)

function spread(samples::Vector{Sample})::Tuple{Float64,Float64}
    v = [s.value for s in samples]
    return extrema(smooth(v))
end
